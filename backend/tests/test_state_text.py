"""A positive result nobody acknowledged: the facility gets a text, then the state."""

from __future__ import annotations

import pytest
from django.core.management import call_command
from django.utils import timezone

from apps.accounts.models import Role, User
from apps.alerts import engine
from apps.alerts.models import Alert
from apps.messaging import gateway
from apps.messaging.models import InboundMessage, OutboundMessage

pytestmark = pytest.mark.django_db
PHONE = "+2348010000001"


@pytest.fixture
def sent(monkeypatch, settings):
    """Every body that would leave for the gateway, with its number."""
    settings.CELERY_TASK_ALWAYS_EAGER = True
    from config.celery import app

    monkeypatch.setattr(app.conf, "task_always_eager", True)
    bodies: list = []

    def post(number, body):
        bodies.append((number, body))
        return {"message_id": f"m{len(bodies)}"}

    monkeypatch.setattr(gateway, "_post_to_termii", post)
    call_command("seed_programme", verbosity=0)
    return bodies


def state_supervisor(state, name, **fields):
    return User.objects.create(
        username=name, cognito_sub=name, role=Role.STATE_MANAGER, state=state,
        **{"phone_number": PHONE, **fields},
    )


def run(capture):
    with capture(execute=True):
        return engine.evaluate_all_rules()


FACILITY_PHONE = "+2348010000009"


@pytest.fixture
def facility_phone(supervisor):
    supervisor.phone_number = FACILITY_PHONE
    supervisor.save()


def age(sample, hours):
    type(sample).objects.filter(pk=sample.pk).update(
        result_entered_at=timezone.now() - timezone.timedelta(hours=hours)
    )


def test_the_facility_at_two_hours_the_state_at_six_each_once(
    sample_factory, facility, sent, facility_phone, django_capture_on_commit_callbacks
):
    state_supervisor(facility.lga.state, "state.one")
    sample = sample_factory(entered_hours_ago=1)
    seen = []
    for hours in (1, 2.1, 5.9, 6.1, 30):
        age(sample, hours)
        run(django_capture_on_commit_callbacks)
        run(django_capture_on_commit_callbacks)
        seen.append([number for number, _ in sent])
    assert seen == [
        [], [FACILITY_PHONE], [FACILITY_PHONE],
        [FACILITY_PHONE, PHONE], [FACILITY_PHONE, PHONE],
    ]
    code = sample.appointment.infant.baby_code
    assert all(code in body and len(body) <= 160 for _, body in sent)
    assert facility.code in sent[1][1]


def test_an_acknowledged_result_never_reaches_the_state(
    sample_factory, facility, sent, facility_phone, api_client,
    django_capture_on_commit_callbacks,
):
    state_supervisor(facility.lga.state, "state.one")
    sample = sample_factory(entered_hours_ago=3)
    run(django_capture_on_commit_callbacks)
    assert api_client.post(f"/api/v1/eid/samples/{sample.pk}/acknowledge/").status_code == 200
    age(sample, 7)
    run(django_capture_on_commit_callbacks)
    assert [number for number, _ in sent] == [FACILITY_PHONE]


def test_acknowledging_only_the_alert_does_not_stop_the_state_text(
    sample_factory, facility, sent, facility_phone, api_client,
    django_capture_on_commit_callbacks,
):
    state_supervisor(facility.lga.state, "state.one")
    sample = sample_factory(entered_hours_ago=3)
    run(django_capture_on_commit_callbacks)
    alert = Alert.objects.get(alert_type="POS_UNACK")
    api_client.post(f"/api/v1/alerts/{alert.pk}/acknowledge/")
    age(sample, 7)
    run(django_capture_on_commit_callbacks)
    assert [number for number, _ in sent] == [FACILITY_PHONE, PHONE]


def test_the_other_rules_send_no_text(
    sent, sample_factory, facility, facility_phone, django_capture_on_commit_callbacks
):
    """They hold the same flags. Turning them on is a decision nobody has made."""
    state_supervisor(facility.lga.state, "state.one")
    appointment = sample_factory(entered_hours_ago=1).appointment
    type(appointment).objects.filter(pk=appointment.pk).update(
        status="SCHEDULED", due_date=timezone.localdate() - timezone.timedelta(days=10)
    )
    run(django_capture_on_commit_callbacks)
    assert Alert.objects.filter(alert_type="EID_MISSED").exists()
    assert sent == []


def test_only_active_supervisors_of_that_state(
    sample_factory, facility, sent, django_capture_on_commit_callbacks
):
    from apps.registry.models import State

    elsewhere = State.objects.create(name="Elsewhere", code="ZZ")
    state_supervisor(facility.lga.state, "a", phone_number="+2348010000002")
    state_supervisor(facility.lga.state, "b", phone_number="+2348010000003")
    state_supervisor(facility.lga.state, "left", is_active=False)
    state_supervisor(elsewhere, "other")
    sample_factory(entered_hours_ago=7)
    run(django_capture_on_commit_callbacks)
    assert sorted(number for number, _ in sent) == ["+2348010000002", "+2348010000003"]


def test_a_reply_from_the_state_is_not_an_acknowledgement(
    sample_factory, facility, sent, django_capture_on_commit_callbacks
):
    state_supervisor(facility.lga.state, "state.one")
    sample_factory(entered_hours_ago=7)
    run(django_capture_on_commit_callbacks)
    inbound = gateway.handle_inbound(PHONE, "DONE")
    assert inbound.parse_status == InboundMessage.ParseStatus.UNMATCHED
    assert Alert.objects.get(alert_type="POS_UNACK").acknowledged_at is None


def test_no_number_still_raises_the_alert_and_logs_it(
    sample_factory, facility, sent, caplog, django_capture_on_commit_callbacks
):
    state_supervisor(facility.lga.state, "state.one", phone_number="")
    sample_factory(entered_hours_ago=7)
    run(django_capture_on_commit_callbacks)
    assert Alert.objects.filter(alert_type="POS_UNACK").count() == 1
    assert sent == [] and "was not texted" in caplog.text


def test_a_text_lost_in_a_queue_outage_is_sent_later(
    sample_factory, facility, sent, monkeypatch, django_capture_on_commit_callbacks
):
    from apps.messaging import tasks

    state_supervisor(facility.lga.state, "state.one")
    sample_factory(entered_hours_ago=7)
    real = tasks.send_message.delay
    monkeypatch.setattr(tasks.send_message, "delay", lambda *_: 1 / 0)
    run(django_capture_on_commit_callbacks)
    message = OutboundMessage.objects.get()
    assert (message.status, sent) == ("QUEUED", [])

    monkeypatch.setattr(tasks.send_message, "delay", real)
    assert gateway.requeue_stalled() == 0  # It may only be waiting for a retry.
    OutboundMessage.objects.update(updated_at=timezone.now() - timezone.timedelta(hours=1))
    Alert.objects.update(acknowledged_at=timezone.now())
    assert gateway.requeue_stalled() == 0  # Somebody has seen the result since.
    Alert.objects.update(acknowledged_at=None)
    assert gateway.requeue_stalled() == 1
    assert len(sent) == 1


def test_a_sender_name_that_discloses_is_refused(settings):
    for name in ("", "X-PMTCT"):
        settings.TERMII = {**settings.TERMII, "API_KEY": "x", "SENDER_ID": name}
        with pytest.raises(gateway.GatewayError, match="sender name"):
            gateway._post_to_termii(PHONE, "text")


def test_the_wait_between_attempts_grows(settings, sent, facility, monkeypatch):
    settings.TERMII = {**settings.TERMII, "MAX_RETRIES": 3}

    def fail(*_):
        raise gateway.GatewayError("down")

    monkeypatch.setattr(gateway, "_post_to_termii", fail)
    message = OutboundMessage.objects.create(
        facility=facility, recipient_kind="MENTOR_MOTHER", recipient_msisdn=PHONE,
        template_key="sync_reminder", render_arguments={},
    )
    waits = []

    class Task:
        def retry(self, exc, countdown):
            waits.append(countdown)
            return RuntimeError("retry")

    for _ in range(2):
        with pytest.raises(RuntimeError):
            gateway.dispatch(str(message.pk), task=Task())
    gateway.dispatch(str(message.pk), task=Task())
    message.refresh_from_db()
    assert 60 <= waits[0] <= 90 and 120 <= waits[1] <= 180
    assert message.status == "FAILED"


def test_no_text_names_a_partner():
    from apps.messaging.services import DEFAULT_TEMPLATES

    for template in DEFAULT_TEMPLATES:
        assert not any(name in template["body"] for name in ("IHVN", "APIN"))
