"""WhatsApp reminders to mentor mothers, and the bot that answers them."""

from __future__ import annotations

import hashlib
import hmac
import io
import json
import urllib.error
from types import SimpleNamespace

import pytest
from django.conf import settings
from django.core.management import call_command
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import Role, User
from apps.alerts.models import Alert, AlertRule
from apps.audit.models import AuditLog
from apps.messaging import gateway, whatsapp
from apps.messaging.models import InboundMessage, OutboundMessage, ReminderSchedule
from apps.registry.models import MentorMother

pytestmark = pytest.mark.django_db
URL = "/api/v1/messaging/webhooks/whatsapp/"
PHONE = "+2348010000000"


@pytest.fixture
def meta(monkeypatch, settings):
    """Every payload that would leave for Meta, and every SMS for Termii."""
    from config.celery import app

    settings.WHATSAPP = {
        **settings.WHATSAPP, "TOKEN": "token", "PHONE_NUMBER_ID": "111",
        "APP_SECRET": "app-secret", "VERIFY_TOKEN": "verify",
    }
    settings.CELERY_TASK_ALWAYS_EAGER = True
    monkeypatch.setattr(app.conf, "task_always_eager", True)
    call_command("seed_programme", verbosity=0)

    out = SimpleNamespace(payloads=[], texts=[], down=False)

    def urlopen(request, timeout):
        if out.down:
            raise urllib.error.URLError("no route")
        assert request.full_url == "https://graph.facebook.com/v26.0/111/messages"
        assert request.headers["Authorization"] == "Bearer token"
        out.payloads.append(json.loads(request.data))
        return io.BytesIO(json.dumps({"messages": [{"id": f"w{len(out.payloads)}"}]}).encode())

    def text(number, body):
        out.texts.append(body)
        return {"message_id": f"t{len(out.texts)}"}

    monkeypatch.setattr(whatsapp.urllib.request, "urlopen", urlopen)
    monkeypatch.setattr(gateway, "_post_to_termii", text)
    return out


@pytest.fixture
def agreed(mentor_mother):
    mentor_mother.whatsapp_agreed_at = timezone.now()
    mentor_mother.save()
    return mentor_mother


@pytest.fixture
def task(meta, facility):
    """Give a mentor mother an open task."""
    numbers = iter(range(1000))

    def make(mentor, *, severity="HIGH", status="OPEN"):
        n = next(numbers)
        return Alert.objects.create(
            rule=AlertRule.objects.first(), alert_type="EID_DUE", severity=severity,
            status=status, facility=facility, assigned_mentor_mother=mentor,
            subject_type="x", subject_id=mentor.pk, deduplication_key=f"t{n}", title="t",
        )

    return make


@pytest.fixture
def run(django_capture_on_commit_callbacks):
    def go(key="tasks_today"):
        with django_capture_on_commit_callbacks(execute=True):
            return whatsapp.run_reminder(key)

    return go


@pytest.fixture
def call(django_capture_on_commit_callbacks):
    """A signed callback from Meta."""

    def go(*, secret="app-secret", number_id="111", **value):
        body = json.dumps({
            "object": "whatsapp_business_account",
            "entry": [{"id": "1", "changes": [{
                "field": "messages",
                "value": {"metadata": {"phone_number_id": number_id}, **value},
            }]}],
        }).encode()
        signature = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
        with django_capture_on_commit_callbacks(execute=True):
            return APIClient().post(
                URL, data=body, content_type="application/json",
                HTTP_X_HUB_SIGNATURE_256=f"sha256={signature}",
            )

    return go


def says(text, number="2348010000000", id="in1", **more):
    message = {"from": number, "id": id, "type": "text", "text": {"body": text}}
    return {"messages": [{k: v for k, v in message.items() if v is not None}], **more}


# -- What leaves -----------------------------------------------------------------


def test_a_reminder_names_the_approved_template_and_carries_only_a_count(
    meta, agreed, task, run
):
    task(agreed)
    task(agreed, status="ESCALATED")
    task(agreed, status="RESOLVED")
    assert run() == {"queued": 1}
    assert meta.payloads == [{
        "messaging_product": "whatsapp", "recipient_type": "individual", "to": PHONE,
        "type": "template",
        "template": {
            "name": "mmdsa_tasks_today", "language": {"code": "en"},
            "components": [{"type": "body", "parameters": [
                {"type": "text", "parameter_name": "tasks", "text": "You have 2 tasks"},
            ]}],
        },
    }]
    assert OutboundMessage.objects.get().status == "SENT"


@pytest.mark.parametrize("key", [*whatsapp.REMINDERS, *whatsapp.REPLIES])
def test_every_text_passes_the_stricter_guard(key):
    result = whatsapp.check_whatsapp_body(whatsapp.render(key, {"tasks": "You have 12 tasks"}))
    assert result.passed, result.violations


@pytest.mark.parametrize("body", [
    "Baby BX7K2MQP needs a visit", "See BX7K2MQP", "MM-TS-01-1 has tasks",
    "Go to the clinic", "An appointment is due", "Her result is ready", "APIN tasks",
    "Two clients wait", "HIV",
])
def test_the_guard_refuses_what_an_sms_may_hold(body):
    assert not whatsapp.check_whatsapp_body(body).passed


def test_a_text_that_fails_the_guard_never_leaves(meta, agreed, monkeypatch, task, run):
    monkeypatch.setitem(
        whatsapp.REMINDERS, "tasks_today",
        {**whatsapp.REMINDERS["tasks_today"], "text": "{tasks} at the clinic"},
    )
    task(agreed)
    run()
    assert (meta.payloads, meta.texts) == ([], [])
    assert OutboundMessage.objects.get().status == "BLOCKED"


def test_the_runbook_gives_meta_the_text_the_code_checks():
    """Meta sends the text that it approved. The guard checks the one in the code."""
    runbook = (settings.BASE_DIR.parent / "docs" / "RUNBOOK.md").read_text()
    for reminder in whatsapp.REMINDERS.values():
        assert "> " + reminder["text"].replace("{tasks}", "{{tasks}}") + "\n" in runbook


# -- Who gets it -----------------------------------------------------------------


@pytest.mark.parametrize("change", [
    {"whatsapp_agreed_at": None},
    {"whatsapp_stopped_at": timezone.now()},
    {"status": "ON_LEAVE"},
    {"status": "EXITED"},
])
def test_nobody_gets_one_without_agreement_or_while_away(meta, agreed, task, run, change):
    task(agreed)
    MentorMother.objects.filter(pk=agreed.pk).update(**change)
    assert run() == {"queued": 0}
    assert meta.payloads == []


def test_no_tasks_means_no_message(meta, agreed, run):
    assert run() == {"queued": 0}


def test_the_afternoon_run_is_only_for_urgent_tasks(meta, agreed, task, run):
    task(agreed)
    assert run("urgent_tasks") == {"queued": 0}
    task(agreed, severity="CRITICAL")
    assert run("urgent_tasks") == {"queued": 1}


def test_a_second_run_on_the_same_day_sends_nothing(meta, agreed, task, run):
    task(agreed)
    run()
    assert run() == {"queued": 0}
    OutboundMessage.objects.update(queued_at=timezone.now() - timezone.timedelta(days=1))
    assert run() == {"queued": 1}


def test_a_stop_that_arrives_while_the_reminder_waits_wins(meta, agreed, task):
    task(agreed)
    whatsapp.run_reminder("tasks_today")  # The commit hooks do not run: it waits.
    whatsapp.set_agreement(agreed, False, by_herself=True, how="")
    message = OutboundMessage.objects.get()
    gateway.dispatch(str(message.pk))
    message.refresh_from_db()
    assert (message.status, meta.payloads) == ("BLOCKED", [])


def test_yesterdays_reminder_is_not_sent_today(meta, agreed, task):
    task(agreed)
    whatsapp.run_reminder("tasks_today")
    OutboundMessage.objects.update(queued_at=timezone.now() - timezone.timedelta(days=1))
    gateway.dispatch(str(OutboundMessage.objects.get().pk))
    assert meta.payloads == []


def test_without_a_connection_nothing_is_queued(meta, agreed, task, run, settings):
    task(agreed)
    settings.WHATSAPP = {**settings.WHATSAPP, "TOKEN": ""}
    assert run()["queued"] == 0
    assert not OutboundMessage.objects.exists()


def test_the_schedule_matches_the_times_on_the_page():
    from config.celery import app

    entries = {
        entry["args"][0]: entry["schedule"]
        for entry in app.conf.beat_schedule.values()
        if entry["task"] == "apps.messaging.tasks.send_reminder"
    }
    assert entries.keys() == whatsapp.REMINDERS.keys()
    for key, reminder in whatsapp.REMINDERS.items():
        assert entries[key].hour == {reminder["hour"]}
        assert entries[key].minute == {reminder["minute"]}
        assert entries[key].day_of_week == {1, 2, 3, 4, 5, 6}


# -- When WhatsApp does not reach her ---------------------------------------------


def test_a_failed_reminder_becomes_one_text(meta, agreed, task, run, call):
    task(agreed)
    run()
    failed = {"id": "w1", "status": "failed", "errors": [{"code": 131026}]}
    call(statuses=[failed])
    call(statuses=[failed])
    assert meta.texts == [
        "You have 1 task in MMDSA today. Please open MMDSA to see the details."
    ]


def test_two_hours_without_delivery_becomes_one_text(
    meta, agreed, task, run, call, django_capture_on_commit_callbacks
):
    task(agreed)
    run()
    with django_capture_on_commit_callbacks(execute=True):
        assert gateway.reconcile()["texted_instead"] == 0
    OutboundMessage.objects.update(sent_at=timezone.now() - timezone.timedelta(hours=3))
    with django_capture_on_commit_callbacks(execute=True):
        assert gateway.reconcile()["texted_instead"] == 1
        assert gateway.reconcile()["texted_instead"] == 0
    call(statuses=[{"id": "w1", "status": "failed"}])
    assert len(meta.texts) == 1


def test_an_unreachable_service_becomes_a_text_after_the_last_attempt(
    meta, agreed, task, settings, django_capture_on_commit_callbacks
):
    task(agreed)
    whatsapp.run_reminder("tasks_today")
    meta.down = True
    with django_capture_on_commit_callbacks(execute=True):
        gateway.dispatch(str(OutboundMessage.objects.get().pk))
    assert OutboundMessage.objects.get(channel="WHATSAPP").status == "FAILED"
    assert len(meta.texts) == 1


def test_delivered_and_read_are_recorded(meta, agreed, task, run, call):
    task(agreed)
    run()
    for status in ("sent", "read", "delivered"):
        call(statuses=[{"id": "w1", "status": status}])
    message = OutboundMessage.objects.get()
    assert message.status == "DELIVERED"
    assert message.delivered_at and message.read_at


# -- The bot ---------------------------------------------------------------------


def test_stop_stops_and_only_she_can_start_again(meta, agreed, task, run, call, api_client):
    task(agreed)
    call(**says("Stop"))
    assert "no more" in meta.payloads[-1]["text"]["body"]
    assert run() == {"queued": 0}

    row = f"/api/v1/registry/mentor-mothers/{agreed.pk}/"
    assert api_client.get(row).json()["whatsapp"] == "STOPPED"
    refused = api_client.patch(row, {"whatsapp_agreed": True}, format="json")
    assert refused.status_code == 400
    assert "Only she" in refused.json()["whatsapp_agreed"][0]

    call(**says("START", id="in2"))
    assert run() == {"queued": 1}
    changes = AuditLog.objects.filter(object_reference=agreed.staff_code, action="UPDATE")
    assert changes.count() == 2


def test_tasks_answers_with_a_number(meta, agreed, task, call):
    call(**says("tasks"))
    task(agreed)
    call(**says("TASKS please", id="in2"))
    assert [p["text"]["body"] for p in meta.payloads] == [
        "You have no tasks waiting in MMDSA now.",
        "You have 1 task in MMDSA now. Please open MMDSA to see the details.",
    ]


def test_what_she_types_is_not_stored(meta, agreed, call, caplog):
    call(**says("Please do not stop. Amina Bello missed her drugs"))
    row = InboundMessage.objects.get()
    assert (row.raw_body, row.parsed_keyword) == ("(not stored)", "HELP")
    assert "Amina" not in caplog.text
    agreed.refresh_from_db()
    assert agreed.whatsapp == "ON"


def test_a_voice_note_gets_the_instructions(meta, agreed, call):
    call(messages=[{"from": "2348010000000", "id": "v1", "type": "audio", "audio": {"id": "9"}}])
    assert "automatic service" in meta.payloads[0]["text"]["body"]


def test_done_does_not_close_a_task(meta, agreed, task, call):
    alert = task(agreed)
    call(**says("DONE"))
    alert.refresh_from_db()
    assert alert.acknowledged_at is None


def test_an_unknown_number_gets_no_answer_and_is_not_stored(meta, agreed, call):
    response = call(**says("STOP", number="2349099999999"))
    assert response.json() == {"status": "accepted"}
    assert meta.payloads == []
    row = InboundMessage.objects.get()
    assert (row.parse_status, row.sender_msisdn) == ("UNMATCHED", "")


def test_the_same_message_twice_gets_one_answer(meta, agreed, call):
    call(**says("TASKS"))
    call(**says("TASKS"))
    assert len(meta.payloads) == 1


def test_stop_works_when_whatsapp_hides_her_number(meta, agreed, task, run, call):
    task(agreed)
    run()
    call(statuses=[{"id": "w1", "status": "delivered", "recipient_user_id": "NG.42"}])
    call(**says("STOP", number=None, contacts=[{"user_id": "NG.42"}]))
    agreed.refresh_from_db()
    assert agreed.whatsapp == "STOPPED"


# -- The door --------------------------------------------------------------------


def test_a_bad_signature_changes_nothing(meta, agreed, call):
    assert call(secret="wrong", **says("STOP")).status_code == 401
    agreed.refresh_from_db()
    assert agreed.whatsapp == "ON"


def test_without_settings_the_door_is_shut(settings, agreed, call):
    settings.WHATSAPP = {**settings.WHATSAPP, "APP_SECRET": ""}
    assert call(secret="", **says("STOP")).status_code == 403


def test_another_number_of_the_same_application_is_ignored(meta, agreed, call):
    call(number_id="222", **says("STOP"))
    assert not InboundMessage.objects.exists()


def test_a_signed_body_that_makes_no_sense_is_ignored(meta):
    for body in (b"no json", b"[]", b'{"entry": [{"changes": [{}]}]}'):
        signature = hmac.new(b"app-secret", body, hashlib.sha256).hexdigest()
        response = APIClient().post(
            URL, data=body, content_type="application/json",
            HTTP_X_HUB_SIGNATURE_256=f"sha256={signature}",
        )
        assert (response.status_code, response.json()) == (200, {"status": "ignored"})


def test_the_registration_handshake(meta):
    ask = {"hub.mode": "subscribe", "hub.challenge": "<b>42</b>"}
    good = APIClient().get(URL, {**ask, "hub.verify_token": "verify"})
    assert (good.status_code, good.content) == (200, b"<b>42</b>")
    assert good["Content-Type"].startswith("text/plain")
    assert APIClient().get(URL, {**ask, "hub.verify_token": "nö"}).status_code == 403


# -- The pages -------------------------------------------------------------------


def client_for(role, **scope):
    user = User.objects.create(username=role, cognito_sub=role, role=role, **scope)
    client = APIClient()
    client.force_authenticate(user)
    return client, user


def test_a_supervisor_records_agreement_and_it_is_audited(mentor_mother, api_client):
    row = f"/api/v1/registry/mentor-mothers/{mentor_mother.pk}/"
    assert api_client.patch(row, {"whatsapp_agreed": True}, format="json").json()["whatsapp"] == "ON"
    entry = AuditLog.objects.get(object_reference=mentor_mother.staff_code, action="UPDATE")
    assert "A supervisor recorded it" in entry.justification
    assert api_client.patch(row, {"whatsapp_agreed": False}, format="json").json()["whatsapp"] == "OFF"


def test_she_switches_her_own_and_sees_only_the_end_of_her_number(mentor_mother, facility):
    client, user = client_for(Role.MENTOR_MOTHER, facility=facility)
    mine = "/api/v1/messaging/reminders/mine/"
    assert client.patch(mine, {"on": True}, format="json").status_code == 403
    mentor_mother.user = user
    mentor_mother.save()
    user.refresh_from_db()
    client.force_authenticate(user)
    assert client.patch(mine, {"on": True}, format="json").json() == {"on": True}
    client.force_authenticate(User.objects.get(pk=user.pk))
    me = client.get("/api/v1/accounts/me/").json()
    assert (me["whatsapp"], me["phone_ending"]) == ("ON", "0000")
    client.patch(mine, {"on": False}, format="json")
    assert MentorMother.objects.get().whatsapp == "STOPPED"


def test_only_an_administrator_pauses_a_reminder(meta, agreed, task, run, api_client, facility):
    switch = "/api/v1/messaging/reminders/tasks_today/"
    task(agreed)
    assert api_client.patch(switch, {"on": False}, format="json").status_code == 403
    state, _ = client_for(Role.STATE_MANAGER, state=facility.lga.state)
    assert state.patch(switch, {"on": False}, format="json").status_code == 200
    assert state.patch("/api/v1/messaging/reminders/x/", {"on": False}, format="json").status_code == 404
    assert run() == {"queued": 0, "reason": "paused"}
    assert ReminderSchedule.objects.get().is_active is False
    assert AuditLog.objects.filter(action="CONFIG_CHANGE").count() == 1
    page = api_client.get("/api/v1/messaging/reminders/").json()
    assert page["may_switch"] is False
    assert [r["on"] for r in page["reminders"]] == [False, True]


def test_the_counts_stay_inside_the_callers_area(meta, agreed, task, run, api_client):
    from apps.registry.models import Facility

    task(agreed)
    run()
    assert api_client.get("/api/v1/messaging/reminders/").json()["sent"] == 1
    other = Facility.objects.create(
        lga=agreed.facility.lga, name="Other", code="TS-01-002", level="PRIMARY"
    )
    OutboundMessage.objects.update(facility=other)
    assert api_client.get("/api/v1/messaging/reminders/").json()["sent"] == 0
