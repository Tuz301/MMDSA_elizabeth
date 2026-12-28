"""
Reminders to mentor mothers on WhatsApp, and the bot that answers them.

A mentor mother is herself a woman living with HIV. A message on her handset can
disclose her own status as well as a client's. WhatsApp adds a second reason for
care: its messaging policy restricts health information, and Meta, a company
outside Nigeria, processes each message. Five rules follow.

1. A message says how many tasks wait and nothing about them. No baby code, no
   appointment, no clinic word. The SMS guard permits a baby code. This one does
   not.
2. Nobody gets a message before she has agreed. When she sends STOP the messages
   stop, and only she can start them again.
3. The bot never stores what she typed. She may type a name.
4. The bot never changes a task. She does that in MMDSA, where a sign-in shows
   who acted.
5. The bot does not answer a number it does not know. An answer would tell a
   stranger that the number belongs to a programme.

Texts live here and not in MessageTemplate. Meta approves the exact wording of
each reminder, so an edit in the database would change nothing on the handset
and would mislead the person who made it.
"""

from __future__ import annotations

import json
import logging
import re
import urllib.error
import urllib.request
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.db.models import Count, Q
from django.utils import timezone

from apps.audit.models import AuditAction
from apps.audit.services import record as audit_record
from apps.registry.models import MentorMother

from .guards import BABY_CODE_PATTERN, PROGRAMME_CODE_PATTERN, GuardResult, check_outbound_body
from .models import InboundMessage, OutboundMessage, ReminderSchedule

logger = logging.getLogger(__name__)

#: The automatic runs. Times are West Africa Time, Monday to Saturday.
REMINDERS = {
    "tasks_today": {
        "name": "Morning tasks",
        "hour": 7,
        "minute": 30,
        "urgent_only": False,
        "text": (
            "Good morning. {tasks} in MMDSA today. Please open MMDSA to see the "
            "details. Reply TASKS at any time to get the count, or STOP to "
            "stop these messages."
        ),
    },
    "urgent_tasks": {
        "name": "Afternoon check",
        "hour": 15,
        "minute": 0,
        "urgent_only": True,
        "text": (
            "Good afternoon. {tasks} still urgent in MMDSA. Please open MMDSA "
            "now. Reply STOP to stop these messages."
        ),
    },
}

#: What the bot answers. WhatsApp accepts free text for 24 hours after she
#: writes, so these need no approval from Meta.
REPLIES = {
    "wa_tasks": "{tasks} in MMDSA now. Please open MMDSA to see the details.",
    "wa_no_tasks": "You have no tasks waiting in MMDSA now.",
    "wa_stopped": (
        "You will get no more of these messages. Send START if you want them again."
    ),
    "wa_started": (
        "Thank you. You will get a short message on the days when tasks wait for "
        "you. Send STOP to stop them."
    ),
    "wa_help": (
        "This is an automatic service and nobody reads this chat. Reply TASKS for "
        "the number of tasks that wait for you, or STOP to stop these messages. "
        "For anything else, please call your supervisor. Do not send names here."
    ),
}

#: Added to the words that no SMS may hold.
_NOT_ON_WHATSAPP = re.compile(
    r"\b(bab(y|ies)|infants?|child(ren)?|mothers?|mentors?|clients?|patients?"
    r"|famil(y|ies)|clinics?|hospitals?|health|appointments?|samples?|tests?"
    r"|visits?|results?|facility|apin|ihvn)\b",
    re.IGNORECASE,
)

SETTINGS_NEEDED = ("TOKEN", "PHONE_NUMBER_ID", "APP_SECRET", "VERIFY_TOKEN")


def is_connected() -> bool:
    return all(settings.WHATSAPP[name] for name in SETTINGS_NEEDED)


def check_whatsapp_body(body: str) -> GuardResult:
    """The SMS guard, and then the stricter rule: a count, and nothing about it."""
    violations = list(check_outbound_body(body).violations)
    if found := _NOT_ON_WHATSAPP.search(body):
        violations.append(f"The body contains the word {found.group(0)!r}.")
    if BABY_CODE_PATTERN.search(body) or PROGRAMME_CODE_PATTERN.search(body):
        violations.append("The body contains a programme code.")
    return GuardResult(passed=not violations, violations=violations)


def in_words(count: int) -> str:
    return f"You have {count} task{'' if count == 1 else 's'}"


def render(key: str, arguments: dict) -> str:
    text = REMINDERS[key]["text"] if key in REMINDERS else REPLIES[key]
    return text.format(**arguments)


# ---------------------------------------------------------------------------
# The automatic runs
# ---------------------------------------------------------------------------


def who_agreed():
    return MentorMother.objects.filter(
        status=MentorMother.Status.ACTIVE,
        whatsapp_agreed_at__isnull=False,
        whatsapp_stopped_at__isnull=True,
    )


def _open_tasks(mentors) -> dict:
    """Open tasks for each mentor mother: the same ones her Alerts page shows."""
    from apps.alerts.models import Alert, Severity

    rows = (
        Alert.objects.filter(
            assigned_mentor_mother__in=mentors,
            status__in=[Alert.Status.OPEN, Alert.Status.ESCALATED],
        )
        .order_by()
        .values("assigned_mentor_mother")
        .annotate(every=Count("id"), urgent=Count("id", filter=Q(severity=Severity.CRITICAL)))
    )
    return {row["assigned_mentor_mother"]: row for row in rows}


def run_reminder(key: str) -> dict:
    """
    Queue one reminder for each mentor mother who agreed and has tasks waiting.

    The schedule row stays locked for the whole run and nobody gets the same
    reminder twice in a day, so a run that the queue delivers twice is harmless.
    """
    reminder = REMINDERS[key]
    if not is_connected():
        return {"queued": 0, "reason": "WhatsApp is not connected"}

    with transaction.atomic():
        ReminderSchedule.objects.get_or_create(key=key)
        schedule = ReminderSchedule.objects.select_for_update().get(key=key)
        if not schedule.is_active:
            return {"queued": 0, "reason": "paused"}

        mentors = list(who_agreed().select_related("facility"))
        tasks = _open_tasks(mentors)
        reminded = set(
            OutboundMessage.objects.filter(
                template_key=key, queued_at__date=timezone.localdate()
            ).values_list("recipient_reference", flat=True)
        )
        queued = 0
        for mentor in mentors:
            count = tasks.get(mentor.pk, {}).get("urgent" if reminder["urgent_only"] else "every", 0)
            if not count or mentor.staff_code in reminded:
                continue
            _queue(mentor, key, {"tasks": in_words(count)})
            queued += 1

        schedule.last_run_at = timezone.now()
        schedule.last_queued = queued
        schedule.save(update_fields=["last_run_at", "last_queued", "updated_at"])
    return {"queued": queued}


def _queue(mentor: MentorMother, key: str, arguments: dict) -> OutboundMessage:
    from .tasks import send_message

    message = OutboundMessage.objects.create(
        channel=OutboundMessage.Channel.WHATSAPP,
        facility=mentor.facility,
        recipient_kind=OutboundMessage.Recipient.MENTOR_MOTHER,
        recipient_msisdn=mentor.phone_number,
        recipient_reference=mentor.staff_code,
        template_key=key,
        render_arguments=arguments,
    )
    transaction.on_commit(lambda: send_message.delay(str(message.pk)), robust=True)
    return message


def reason_not_to_send(message: OutboundMessage) -> str:
    """A reminder can wait in the queue. Look again before it leaves."""
    if message.template_key not in REMINDERS:
        return ""
    if timezone.localdate(message.queued_at) != timezone.localdate():
        return "The day of this reminder has passed."
    if not (
        who_agreed()
        .filter(staff_code=message.recipient_reference)
        .exists()
    ):
        return "She has not agreed to these messages, or she stopped them."
    return ""


def text_instead(message: OutboundMessage) -> None:
    """
    WhatsApp did not reach her, for example because she has no data. Text her.

    The caller changes the status first, and calls this once.
    """
    from .services import queue_templated_message

    if message.template_key not in REMINDERS or reason_not_to_send(message):
        return
    queue_templated_message(
        template_key="tasks_waiting",
        recipient_kind=message.recipient_kind,
        msisdn=message.recipient_msisdn,
        recipient_reference=message.recipient_reference,
        facility=message.facility,
        arguments=message.render_arguments,
    )


def text_the_unreached() -> int:
    """Text everyone whose reminder WhatsApp has not delivered in two hours."""
    waiting = OutboundMessage.objects.filter(
        channel=OutboundMessage.Channel.WHATSAPP,
        template_key__in=REMINDERS,
        status=OutboundMessage.Status.SENT,
        sent_at__lt=timezone.now() - timedelta(hours=2),
    ).values_list("pk", flat=True)
    texted = 0
    for pk in list(waiting):
        with transaction.atomic():
            message = (
                OutboundMessage.objects.select_for_update()
                .filter(pk=pk, status=OutboundMessage.Status.SENT)
                .first()
            )
            if message is None:
                continue
            message.status = OutboundMessage.Status.EXPIRED
            message.save(update_fields=["status", "updated_at"])
            text_instead(message)
            texted += 1
    return texted


# ---------------------------------------------------------------------------
# Meta's Cloud API
# ---------------------------------------------------------------------------


def post(message: OutboundMessage, body: str) -> dict:
    """Send one message. A reminder names its approved template; a reply is text."""
    from .gateway import GatewayError

    cfg = settings.WHATSAPP
    if not is_connected():
        raise GatewayError("WhatsApp is not connected.")

    payload = {
        "messaging_product": "whatsapp",
        "recipient_type": "individual",
        "to": message.recipient_msisdn,
    }
    if message.template_key in REMINDERS:
        payload |= {
            "type": "template",
            "template": {
                "name": f"mmdsa_{message.template_key}",
                "language": {"code": "en"},
                "components": [
                    {
                        "type": "body",
                        "parameters": [
                            {"type": "text", "parameter_name": name, "text": str(value)}
                            for name, value in message.render_arguments.items()
                        ],
                    }
                ],
            },
        }
    else:
        payload |= {"type": "text", "text": {"preview_url": False, "body": body}}

    request = urllib.request.Request(
        f"https://graph.facebook.com/{cfg['API_VERSION']}/{cfg['PHONE_NUMBER_ID']}/messages",
        data=json.dumps(payload).encode(),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {cfg['TOKEN']}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=cfg["TIMEOUT_SECONDS"]) as response:
            answer = json.loads(response.read().decode())
        return {"message_id": answer["messages"][0]["id"], "message": "accepted"}
    except urllib.error.HTTPError as exc:
        raise GatewayError(f"WhatsApp returned HTTP {exc.code}.") from exc
    except OSError as exc:
        reason = getattr(exc, "reason", None) or type(exc).__name__
        raise GatewayError(f"Could not reach WhatsApp: {reason}.") from exc
    except (ValueError, KeyError, IndexError, TypeError) as exc:
        raise GatewayError("WhatsApp returned an answer that could not be read.") from exc


# ---------------------------------------------------------------------------
# The bot
# ---------------------------------------------------------------------------


def _digits(number: str) -> str:
    return re.sub(r"\D", "", number)


def _who_wrote(number: str, user_id: str) -> MentorMother | None:
    """
    Find the mentor mother behind a message.

    WhatsApp can hide the number of a person who has a username, and then gives
    only its own identifier for her. handle_status learns that identifier from
    the first delivery, so a STOP still works.
    """
    # shortcut: both columns are encrypted, so this reads every active row. A
    # keyed hash column replaces it above a few thousand mentor mothers.
    for mentor in MentorMother.objects.exclude(
        status=MentorMother.Status.EXITED
    ).select_related("facility"):
        if number and _digits(mentor.phone_number) == _digits(number):
            return mentor
        if user_id and mentor.whatsapp_user_id == user_id:
            return mentor
    return None


def set_agreement(mentor: MentorMother, on: bool, *, by_herself: bool, how: str) -> None:
    """Record that reminders start or stop, and who decided it."""
    now = timezone.now()
    mentor.whatsapp_agreed_at = now if on else None
    if by_herself:
        mentor.whatsapp_stopped_at = None if on else now
    mentor.save(update_fields=["whatsapp_agreed_at", "whatsapp_stopped_at", "updated_at"])
    audit_record(
        action=AuditAction.UPDATE,
        obj=mentor,
        object_reference=mentor.staff_code,
        fields=["whatsapp_agreed_at", "whatsapp_stopped_at"],
        justification=f"WhatsApp reminders {'on' if on else 'off'}. {how}",
    )


def handle_message(*, number: str, user_id: str, text: str, provider_id: str) -> InboundMessage:
    """Answer one incoming message. An empty text is a picture or a voice note."""
    if provider_id:
        repeated = InboundMessage.objects.filter(provider_message_id=provider_id).first()
        if repeated is not None:
            return repeated

    words = re.findall(r"[A-Z]+", text.upper())
    # Only a message that begins with the command is one. "Please do not stop"
    # is not a request to stop.
    command = words[0] if words and words[0] in {"STOP", "START", "TASKS"} else "HELP"
    mentor = _who_wrote(number, user_id)
    inbound = InboundMessage(
        channel=OutboundMessage.Channel.WHATSAPP,
        sender_msisdn=mentor.phone_number if mentor else "",
        raw_body=command if words[:1] == [command] else "(not stored)",
        parsed_keyword=command,
        provider_message_id=provider_id[:80],
        mentor_mother=mentor,
    )
    if mentor is None:
        inbound.parse_status = InboundMessage.ParseStatus.UNMATCHED
        inbound.save()
        return inbound

    inbound.parse_status = InboundMessage.ParseStatus.MATCHED
    with transaction.atomic():
        if command == "STOP":
            set_agreement(mentor, False, by_herself=True, how="She sent STOP.")
            _queue(mentor, "wa_stopped", {})
        elif command == "START":
            set_agreement(mentor, True, by_herself=True, how="She sent START.")
            _queue(mentor, "wa_started", {})
        elif command == "TASKS":
            count = _open_tasks([mentor]).get(mentor.pk, {}).get("every", 0)
            if count:
                _queue(mentor, "wa_tasks", {"tasks": in_words(count)})
            else:
                _queue(mentor, "wa_no_tasks", {})
        else:
            _queue(mentor, "wa_help", {})
        inbound.action_taken = f"Answered {command}."
        inbound.save()
    return inbound


def handle_status(status: dict) -> None:
    """Sent, delivered, read or failed. Every report is kept, as for SMS."""
    from .gateway import handle_delivery_report

    provider_id, name = str(status.get("id") or ""), str(status.get("status") or "")
    if not provider_id or not name:
        return
    errors = status.get("errors") or [{}]
    report = handle_delivery_report(
        provider_id, name, {"timestamp": status.get("timestamp"), "error": errors[0].get("code")}
    )
    user_id = str(status.get("recipient_user_id") or "")[:80]
    if user_id and report.message is not None:
        mentor = MentorMother.objects.filter(
            staff_code=report.message.recipient_reference
        ).first()
        if mentor is not None and mentor.whatsapp_user_id != user_id:
            mentor.whatsapp_user_id = user_id
            mentor.save(update_fields=["whatsapp_user_id", "updated_at"])
