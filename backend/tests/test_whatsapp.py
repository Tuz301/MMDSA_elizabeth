"""WhatsApp reminders to mentor mothers, and the bot that answers them."""

from __future__ import annotations

import hashlib
import hmac
import io
import json
import urllib.error
from datetime import timedelta
from types import SimpleNamespace

import pytest
from django.conf import settings
from django.core.management import call_command
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import Role, User
from apps.alerts.models import Alert, AlertRule
from apps.audit.models import AuditLog
from apps.eid.models import ArtLinkage, EidAppointment, EidSample
from apps.messaging import gateway, whatsapp
from apps.messaging.guidance import day, tasks_for
from apps.messaging.models import InboundMessage, OutboundMessage, ReminderSchedule
from apps.registry.models import Client, Infant, MentorMother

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
    """Give a mentor mother an open task about a child of her own."""

    def make(mentor, *, kind="EID_DUE", status="OPEN", days=2, **subject):
        n = Client.objects.count() + 1
        mother = Client.objects.create(
            facility=facility, mentor_mother=mentor, client_code=f"CL-W-{n}",
            full_name="Amina Bello",
        )
        infant = Infant.objects.create(
            mother=mother, facility=facility, sex="F",
            date_of_birth=timezone.localdate() - timedelta(days=60),
        )
        row = appointment = EidAppointment.objects.create(
            infant=infant, milestone="WEEK_6",
            due_date=timezone.localdate() + timedelta(days=days),
            **(subject if kind.startswith("EID") else {}),
        )
        if kind in {"POS_UNACK", "LINK_OVERDUE"}:
            row = EidSample.objects.create(
                appointment=appointment, sample_identifier=f"S-{n}", result="POSITIVE",
                collected_on=timezone.localdate(), **(subject if kind == "POS_UNACK" else {}),
            )
        if kind == "LINK_OVERDUE":
            row = ArtLinkage.objects.create(infant=infant, triggering_sample=row, **subject)
        alert = alert_about(row, kind, mentor, status=status)
        alert.infant = infant
        return alert

    return make


def alert_about(row, kind, mentor, status="OPEN"):
    rule = AlertRule.objects.get(alert_type=kind)
    return Alert.objects.create(
        rule=rule, alert_type=kind, severity=rule.severity, status=status,
        facility=mentor.facility, assigned_mentor_mother=mentor,
        subject_type=row._meta.label, subject_id=row.pk, title="t",
        deduplication_key=f"{kind}:{row.pk}",
    )


def lines(mentor):
    return [t.text for t in tasks_for([mentor])[mentor.pk]]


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


def test_a_reminder_says_which_child_what_to_do_and_by_when(meta, agreed, task, run):
    late = task(agreed, kind="EID_MISSED", days=-5)
    urgent = task(agreed, kind="LINK_OVERDUE", status="ESCALATED")
    task(agreed, status="RESOLVED")
    missed_on = day(timezone.localdate() - timedelta(days=5))
    assert run() == {"queued": 1}
    values = {
        "summary": "You have 2 tasks today.",
        "first": (
            f"{urgent.infant.baby_code}: URGENT. Visit the family today. Ask what stops "
            f"them from coming, and tell your supervisor."
        ),
        "second": (
            f"{late.infant.baby_code}: did not come on {missed_on}. Visit the family and "
            f"agree a new day."
        ),
    }
    assert meta.payloads == [{
        "messaging_product": "whatsapp", "recipient_type": "individual", "to": PHONE,
        "type": "template",
        "template": {
            "name": "mmdsa_tasks_2", "language": {"code": "en"},
            "components": [{"type": "body", "parameters": [
                {"type": "text", "parameter_name": name, "text": text}
                for name, text in values.items()
            ]}],
        },
    }]
    assert OutboundMessage.objects.get().status == "SENT"


def test_a_long_list_names_three_and_the_bot_gives_the_rest(meta, agreed, task, run, call):
    for _ in range(17):
        task(agreed)
    run()
    sent = meta.payloads[0]["template"]
    assert sent["name"] == "mmdsa_tasks_3"
    assert sent["components"][0]["parameters"][0]["text"] == (
        "You have 17 tasks today. Start with these."
    )
    call(**says("TASKS"))
    body = meta.payloads[1]["text"]["body"]
    assert body.count("the appointment is on") == 15
    assert "2 more are in MMDSA." in body


def test_no_value_breaks_the_rules_of_meta(meta, agreed, task, run):
    """No line break in a value, no variable at either end, and at most 1,024 characters."""
    for kind in ("POS_UNACK", "LINK_OVERDUE", "EID_MISSED", "EID_DUE"):
        task(agreed, kind=kind, days=-5 if kind == "EID_MISSED" else 0)
    run()
    message = OutboundMessage.objects.get()
    assert not any("\n" in value for value in message.render_arguments.values())
    assert len(whatsapp.render(message.template_key, message.render_arguments)) <= 1024
    for text in whatsapp.TEMPLATES.values():
        assert not text.startswith("{") and not text.endswith("}")


# -- Whether it is still true ------------------------------------------------------


@pytest.mark.parametrize(("kind", "change"), [
    ("EID_DUE", {"status": "ATTENDED"}),
    ("EID_MISSED", {"status": "CANCELLED"}),
    ("EID_MISSED", {"status": "RESCHEDULED", "days": 20}),
    ("POS_UNACK", {"result_acknowledged_at": timezone.now()}),
    ("LINK_OVERDUE", {"status": "STARTED"}),
])
def test_work_that_is_done_is_not_sent_again(meta, agreed, task, kind, change):
    days = change.pop("days", 2) if "days" in change else 2
    alert = task(agreed, kind=kind, days=days)
    model = {"EID_DUE": EidAppointment, "EID_MISSED": EidAppointment,
             "POS_UNACK": EidSample, "LINK_OVERDUE": ArtLinkage}[kind]
    if days == 2:
        assert len(lines(agreed)) == 1
    model.objects.filter(pk=alert.subject_id).update(**change)
    assert lines(agreed) == []


@pytest.mark.parametrize("outcome", ["DECEASED", "TRANSFERRED", "NEG_DISCHARGED", "POS_ON_ART"])
def test_nobody_is_sent_to_a_family_that_has_left_or_lost_the_child(meta, agreed, task, outcome):
    alert = task(agreed)
    Infant.objects.filter(pk=alert.infant.pk).update(outcome=outcome)
    assert lines(agreed) == []


def test_a_mother_who_transferred_is_not_on_the_list(meta, agreed, task):
    task(agreed)
    Client.objects.update(status="TRANSFERRED")
    assert lines(agreed) == []


def test_a_new_day_replaces_the_old_one(meta, agreed, task):
    task(agreed, kind="EID_MISSED", status="OPEN", days=2)
    EidAppointment.objects.update(status="RESCHEDULED")
    assert f"the appointment is on {day(timezone.localdate() + timedelta(days=2))}" in lines(agreed)[0]


@pytest.mark.parametrize(("days", "words"), [
    (0, "the appointment is TODAY"), (-1, "Ask the family if they went"),
])
def test_the_words_follow_the_day(meta, agreed, task, days, words):
    task(agreed, days=days)
    assert words in lines(agreed)[0]


def test_before_the_supervisor_has_read_a_result_she_is_not_sent_to_the_family(
    meta, agreed, task
):
    """One line for each child, and the call to the supervisor comes first."""
    alert = task(agreed, kind="LINK_OVERDUE")
    alert_about(EidSample.objects.get(), "POS_UNACK", agreed)
    assert lines(agreed) == [
        f"{alert.infant.baby_code}: URGENT. Call your supervisor today, before you "
        f"contact the family."
    ]


def test_a_visit_and_a_phone_need_no_code(meta, visit_factory):
    visit = visit_factory(household=None, reported=None, accuracy=None)
    visit.flagged_for_review = True
    visit.server_received_at = None
    visit.save()
    mentor = visit.mentor_mother
    alert_about(visit, "VISIT_FLAG", mentor)
    alert_about(mentor, "SYNC_BACKLOG", mentor)
    first, second = lines(mentor)
    assert "records that are not sent yet" in first
    assert second == f"Your visit on {day(visit.visit_date)}: talk to your supervisor about it."
    type(visit).objects.update(reviewed_at=timezone.now(), server_received_at=timezone.now())
    assert lines(mentor) == []


def test_each_mentor_mother_gets_only_her_own(meta, agreed, task):
    other = MentorMother.objects.create(
        facility=agreed.facility, staff_code="MM-TEST-002", full_name="x", phone_number=PHONE
    )
    hers, theirs = task(agreed), task(other)
    both = tasks_for([agreed, other])
    assert [t.text[:8] for t in both[agreed.pk]] == [hers.infant.baby_code]
    assert [t.text[:8] for t in both[other.pk]] == [theirs.infant.baby_code]


def test_no_message_names_anybody_or_says_what_it_is_about(meta, agreed, task, run, call):
    for kind in ("POS_UNACK", "LINK_OVERDUE", "EID_MISSED", "EID_DUE"):
        task(agreed, kind=kind, days=-5 if kind == "EID_MISSED" else 1)
    run()
    call(**says("TASKS"))
    for message in OutboundMessage.objects.all():
        body = whatsapp.render(message.template_key, message.render_arguments)
        assert whatsapp.check_whatsapp_body(body).passed
        assert "Amina" not in body and "CL-W" not in body


@pytest.mark.parametrize("key", [*whatsapp.REMINDERS, *whatsapp.REPLIES])
def test_every_text_passes_the_stricter_guard(key):
    text = whatsapp.example(key) if key in whatsapp.REMINDERS else whatsapp.REPLIES[key]
    result = whatsapp.check_whatsapp_body(text)
    assert result.passed, result.violations


@pytest.mark.parametrize("body", [
    "Baby BX7K2MQP needs a visit", "MM-TS-01-1 has tasks", "See CL-TS-0001",
    "Go to the clinic", "A test is due", "Her result is ready", "APIN tasks",
    "Two clients wait", "HIV", "Call 08031234567",
])
def test_the_guard_refuses_what_an_sms_may_hold(body):
    assert not whatsapp.check_whatsapp_body(body).passed


def test_a_text_that_fails_the_guard_never_leaves(meta, agreed, monkeypatch, task, run):
    monkeypatch.setitem(whatsapp.TEMPLATES, 1, "{summary} {first} at the clinic")
    task(agreed)
    run()
    assert (meta.payloads, meta.texts) == ([], [])
    assert OutboundMessage.objects.get().status == "BLOCKED"


def test_the_runbook_gives_meta_the_text_the_code_checks():
    """Meta sends the text that it approved. The guard checks the one in the code."""
    runbook = (settings.BASE_DIR.parent / "docs" / "RUNBOOK.md").read_text()
    for number, text in whatsapp.TEMPLATES.items():
        given = text.replace("{", "{{").replace("}", "}}")
        assert f"`mmdsa_tasks_{number}`:\n\n```text\n{given}\n```" in runbook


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
    task(agreed, kind="LINK_OVERDUE")
    assert run("urgent_tasks") == {"queued": 1}


def test_a_second_run_on_the_same_day_sends_nothing(meta, agreed, task, run):
    task(agreed)
    run()
    assert run() == {"queued": 0}
    OutboundMessage.objects.update(queued_at=timezone.now() - timedelta(days=1))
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
    OutboundMessage.objects.update(queued_at=timezone.now() - timedelta(days=1))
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
    code = Infant.objects.get().baby_code
    appointment = day(timezone.localdate() + timedelta(days=2))
    assert meta.texts == [
        f"MMDSA reminder. You have 1 task today. First: {code}: the appointment is on "
        f"{appointment}. Remind the family, and ask if they can come. Then record in "
        f"MMDSA what you did."
    ]


def test_two_hours_without_delivery_becomes_one_text(
    meta, agreed, task, run, call, django_capture_on_commit_callbacks
):
    task(agreed)
    run()
    with django_capture_on_commit_callbacks(execute=True):
        assert gateway.reconcile()["texted_instead"] == 0
    OutboundMessage.objects.update(sent_at=timezone.now() - timedelta(hours=3))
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


def test_tasks_answers_with_the_list(meta, agreed, task, call):
    call(**says("tasks"))
    alert = task(agreed)
    call(**says("TASKS please", id="in2"))
    empty, full = [p["text"]["body"] for p in meta.payloads]
    assert empty == "You have no open tasks now."
    assert full.startswith(f"You have 1 task.\n\n1. {alert.infant.baby_code}: the appointment")
    assert "call your supervisor" in full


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
