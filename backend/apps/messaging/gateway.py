"""
The outbound gateway: SMS through Termii, WhatsApp through whatsapp.py.

Every outbound body passes the privacy guard immediately before dispatch, after
the template has been rendered. Checking the template alone is not enough,
because a rendered argument can carry text the template author never saw.

A blocked message is recorded, not silently dropped. A programme manager needs
to know that an alert did not reach anybody, and needs to know why.

The gateway is the single point where the intervention touches the outside
world. If Termii is unreliable on a pilot network, the causal chain in the
theory of change breaks. That is why the failure rate is a programme alarm.
"""

from __future__ import annotations

import logging
import random
from typing import Any

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from . import whatsapp
from .guards import check_outbound_body, redact_for_log
from .models import DeliveryReport, InboundMessage, OutboundMessage

logger = logging.getLogger(__name__)

#: Termii status values that mean the message will never arrive. A retry on any
#: of these wastes money and does not help.
#: "failed" is WhatsApp's word.
TERMINAL_FAILURES = {
    "DND Active on Phone Number", "Rejected", "Message Failed", "failed",
}


class GatewayError(Exception):
    """The gateway could not accept the message. A retry may succeed."""


def render_body(template_key: str, language: str, arguments: dict[str, Any]) -> str:
    """Render a template. Raises if the template is missing or a key is absent."""
    from .models import MessageTemplate

    template = (
        MessageTemplate.objects.filter(
            key=template_key, language=language, is_active=True
        ).first()
        or MessageTemplate.objects.filter(
            key=template_key, language="en", is_active=True
        ).first()
    )
    if template is None:
        raise GatewayError(f"No active template exists for the key {template_key!r}.")

    try:
        return template.body.format(**arguments)
    except KeyError as exc:
        raise GatewayError(
            f"The template {template_key!r} needs the argument {exc.args[0]!r}, "
            f"which was not supplied."
        ) from exc


def dispatch(message_id: str, task=None) -> dict:
    """
    Send one queued message.

    Called by the Celery task. The task holds the retry policy; this function
    decides whether a retry is worth attempting.
    """
    message = OutboundMessage.objects.select_related("template").get(pk=message_id)

    if message.status not in {OutboundMessage.Status.QUEUED}:
        return {"skipped": True, "status": message.status}

    by_whatsapp = message.channel == OutboundMessage.Channel.WHATSAPP
    if by_whatsapp and (reason := whatsapp.reason_not_to_send(message)):
        message.status = OutboundMessage.Status.BLOCKED
        message.last_error = reason
        message.save(update_fields=["status", "last_error", "updated_at"])
        return {"sent": False, "reason": reason}

    language = message.template.language if message.template else "en"
    try:
        body = (
            whatsapp.render(message.template_key, message.render_arguments)
            if by_whatsapp
            else render_body(message.template_key, language, message.render_arguments)
        )
    except GatewayError as exc:
        message.status = OutboundMessage.Status.FAILED
        message.last_error = str(exc)[:300]
        message.save(update_fields=["status", "last_error", "updated_at"])
        logger.error("Could not render message %s: %s", message_id, exc)
        return {"sent": False, "reason": "render failed"}

    # The privacy guard. Nothing gets past this.
    if by_whatsapp or settings.TERMII["ENFORCE_PHI_GUARD"]:
        result = (
            whatsapp.check_whatsapp_body(body) if by_whatsapp else check_outbound_body(body)
        )
        if not result.passed:
            message.status = OutboundMessage.Status.BLOCKED
            message.guard_violations = result.violations
            message.save(
                update_fields=["status", "guard_violations", "updated_at"]
            )
            logger.error(
                "A message was blocked before dispatch. template=%s violations=%s",
                message.template_key,
                result.violations,
            )
            return {"sent": False, "reason": "blocked by the privacy guard"}

    message.body_length = len(body)
    message.segment_count = max(1, -(-len(body) // 160))
    message.attempt_count += 1

    try:
        response = (
            whatsapp.post(message, body)
            if by_whatsapp
            else _post_to_termii(message.recipient_msisdn, body)
        )
    except GatewayError as exc:
        message.last_error = str(exc)[:300]
        message.status = OutboundMessage.Status.QUEUED
        message.save(
            update_fields=[
                "attempt_count", "last_error", "status", "body_length",
                "segment_count", "updated_at",
            ]
        )
        if task is not None and message.attempt_count < settings.TERMII["MAX_RETRIES"]:
            # 60 s, then 120 s, each with jitter. The retry_backoff option of a
            # Celery task applies only to autoretry_for, so an explicit retry
            # must give its own delay.
            delay = 60 * 2 ** (message.attempt_count - 1)
            raise task.retry(exc=exc, countdown=delay + random.randint(0, delay // 2))
        message.status = OutboundMessage.Status.FAILED
        message.save(update_fields=["status", "updated_at"])
        if by_whatsapp:
            whatsapp.text_instead(message)
        return {"sent": False, "reason": str(exc)}

    message.status = OutboundMessage.Status.SENT
    message.sent_at = timezone.now()
    message.provider_message_id = str(response.get("message_id", ""))[:80]
    message.provider_status_detail = str(response.get("message", ""))[:200]
    message.save(
        update_fields=[
            "status", "sent_at", "provider_message_id", "provider_status_detail",
            "attempt_count", "body_length", "segment_count", "updated_at",
        ]
    )
    logger.info(
        "Message sent. template=%s %s",
        message.template_key,
        redact_for_log(body),
    )
    return {"sent": True, "provider_message_id": message.provider_message_id}


def _post_to_termii(msisdn: str, body: str) -> dict:
    """Call the Termii send endpoint."""
    import json
    import urllib.error
    import urllib.request

    cfg = settings.TERMII
    if not cfg["API_KEY"]:
        raise GatewayError("No Termii API key is configured.")
    # The sender name shows on the handset above the text, so the guard applies
    # to it as well.
    if not cfg["SENDER_ID"] or not check_outbound_body(cfg["SENDER_ID"]).passed:
        raise GatewayError("The sender name is not set, or it discloses the programme.")

    payload = json.dumps(
        {
            "to": msisdn,
            "from": cfg["SENDER_ID"],
            "sms": body,
            "type": "plain",
            "channel": cfg["CHANNEL"],
            "api_key": cfg["API_KEY"],
        }
    ).encode()

    request = urllib.request.Request(
        f"{cfg['BASE_URL']}/api/sms/send",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(
            request, timeout=cfg["TIMEOUT_SECONDS"]
        ) as response:
            return json.loads(response.read().decode())
    except urllib.error.HTTPError as exc:
        raise GatewayError(f"Termii returned HTTP {exc.code}.") from exc
    except OSError as exc:
        # URLError, and also the plain TimeoutError that a gateway causes when
        # it accepts the connection and then sends nothing. That one used to
        # pass through, and left the message queued for ever: not retried, not
        # failed, not counted. The first attempt may have been delivered, so a
        # retry can send a reminder twice. Twice is better than never.
        reason = getattr(exc, "reason", None) or type(exc).__name__
        raise GatewayError(f"Could not reach Termii: {reason}.") from exc
    except json.JSONDecodeError as exc:
        raise GatewayError("Termii returned a response that was not JSON.") from exc


# ---------------------------------------------------------------------------
# Inbound
# ---------------------------------------------------------------------------


def parse_reply(raw_body: str) -> tuple[str, str]:
    """
    Extract the keyword and the code from a reply.

    A reply is expected to look like "DONE BX7K2MQ". Real replies are messier:
    lower case, extra words, a missing code, a code with a transposed
    character. The parser is deliberately forgiving about everything except the
    code itself, which must match exactly, because acting on the wrong infant is
    worse than failing to parse.
    """
    import re

    from apps.registry.models import Infant

    tokens = re.findall(r"[A-Za-z0-9]+", raw_body.upper())
    if not tokens:
        return "", ""

    known_keywords = {"DONE", "SEEN", "YES", "NO", "OK", "HELP", "STOP", "LATER"}
    keyword = next((token for token in tokens if token in known_keywords), "")

    code = ""
    for token in tokens:
        if token.startswith("B") and len(token) == 8:
            if Infant.objects.filter(baby_code=token).exists():
                code = token
                break

    return keyword, code


def handle_inbound(msisdn: str, raw_body: str, provider_message_id: str = "") -> InboundMessage:
    """
    Record an inbound reply and apply its effect.

    A reply that matches an open alert acknowledges that alert. This is how a
    mentor mother without a smartphone closes the loop.
    """
    from apps.alerts.models import Alert
    from apps.registry.models import MentorMother

    # A replayed callback is answered with the row the first delivery created.
    # Termii retries a callback it thinks failed, and acknowledging the same
    # alert twice would misstate when the mentor mother acted. The guard
    # triggers only on a non-empty identifier: a caller with no provider id
    # (a test, a manual replay tool) keeps the old behaviour.
    if provider_message_id:
        existing = InboundMessage.objects.filter(
            provider_message_id=provider_message_id
        ).first()
        if existing is not None:
            return existing

    keyword, code = parse_reply(raw_body)

    inbound = InboundMessage(
        sender_msisdn=msisdn,
        raw_body=raw_body[:320],
        parsed_keyword=keyword,
        parsed_code=code,
        provider_message_id=provider_message_id,
    )

    if not keyword and not code:
        inbound.parse_status = InboundMessage.ParseStatus.UNPARSED
        inbound.save()
        return inbound

    # A telephone number is encrypted, so it cannot be matched with a database
    # filter. Match on the most recent message sent to this number instead.
    # sent_at must be non-null: a queued or blocked message was never sent,
    # so no reply can belong to it — and on Postgres, descending order puts
    # null sent_at rows first, where they would fill the whole window.
    recent = (
        OutboundMessage.objects.filter(
            expects_reply=True,
            reply_received_at__isnull=True,
            sent_at__isnull=False,
        )
        .order_by("-sent_at")[:200]
    )
    match = next((m for m in recent if m.recipient_msisdn == msisdn), None)

    if match is None:
        inbound.parse_status = InboundMessage.ParseStatus.UNMATCHED
        inbound.save()
        logger.info("An inbound reply matched no outstanding message. keyword=%s", keyword)
        return inbound

    inbound.matched_message = match
    inbound.parse_status = InboundMessage.ParseStatus.MATCHED

    if match.recipient_reference:
        inbound.mentor_mother = MentorMother.objects.filter(
            staff_code=match.recipient_reference
        ).first()

    if match.alert_id and keyword in {"DONE", "SEEN", "YES", "OK"}:
        with transaction.atomic():
            alert = Alert.objects.select_for_update().filter(pk=match.alert_id).first()
            if alert is not None:
                alert.acknowledge(user=None, channel="SMS")
        if alert is not None:
            inbound.matched_alert = alert
            inbound.action_taken = f"Acknowledged alert {alert.pk} by SMS reply."

    inbound.save()

    match.reply_received_at = timezone.now()
    match.save(update_fields=["reply_received_at", "updated_at"])
    return inbound


def requeue_stalled() -> int:
    """
    Hand on every message whose task was lost, for example in a queue outage.

    Half an hour is longer than any retry delay, so a message that is only
    waiting for its next attempt is not sent twice. A text that is a day old, or
    whose alert somebody has acknowledged since, would only mislead.
    """
    from datetime import timedelta

    from .tasks import send_message

    now = timezone.now()
    stalled = list(
        OutboundMessage.objects.filter(
            status=OutboundMessage.Status.QUEUED,
            updated_at__lt=now - timedelta(minutes=30),
            created_at__gte=now - timedelta(days=1),
            alert__acknowledged_at__isnull=True,
        ).values_list("pk", flat=True)
    )
    for pk in stalled:
        send_message.delay(str(pk))
    return len(stalled)


def reconcile() -> dict:
    """
    Apply delivery reports that arrived before their message row was updated,
    and expire messages the gateway never confirmed.
    """
    from datetime import timedelta

    texted = whatsapp.text_the_unreached()

    applied = 0
    orphans = DeliveryReport.objects.filter(message__isnull=True)
    for report in orphans:
        message = OutboundMessage.objects.filter(
            provider_message_id=report.provider_message_id
        ).first()
        if message is None:
            continue
        report.message = message
        report.save(update_fields=["message"])
        _apply_status(message, report.provider_status)
        applied += 1

    stale_cutoff = timezone.now() - timedelta(hours=24)
    expired = OutboundMessage.objects.filter(
        status=OutboundMessage.Status.SENT, sent_at__lt=stale_cutoff
    ).update(status=OutboundMessage.Status.EXPIRED, updated_at=timezone.now())

    return {
        "reports_applied": applied,
        "messages_expired": expired,
        "messages_requeued": requeue_stalled(),
        "texted_instead": texted,
    }


#: Callback payload keys that carry personal data. The telephone number is
#: held encrypted on the message row and nowhere else, and the rendered body
#: is deliberately not stored at all. Persisting a raw payload copy would
#: quietly undo both decisions.
_PAYLOAD_KEYS_DROPPED = {"receiver", "sender", "message", "sms", "text", "to", "from"}


def _scrub_payload(payload: dict) -> dict:
    """Keep the operational fields of a callback and drop the personal ones."""
    return {k: v for k, v in payload.items() if k not in _PAYLOAD_KEYS_DROPPED}


def handle_delivery_report(
    provider_message_id: str, provider_status: str, payload: dict
) -> DeliveryReport:
    """
    Record a delivery notification and apply it if the message is known.

    A report that names no known message is kept as an orphan; the scheduled
    reconcile() pass attaches it later, because Termii can report delivery
    before the send response has been committed on our side.

    Deduplication is on the (message id, status) pair, not the id alone:
    Termii legitimately sends several reports for one message as it moves
    through statuses, and the DeliveryReport docstring promises that every
    callback is kept. Only a byte-identical repeat is collapsed.
    """
    report, created = DeliveryReport.objects.get_or_create(
        provider_message_id=provider_message_id[:80],
        provider_status=provider_status[:40],
        defaults={"provider_payload": _scrub_payload(payload)},
    )
    if not created:
        return report

    message = OutboundMessage.objects.filter(
        provider_message_id=provider_message_id[:80]
    ).first()
    if message is not None:
        report.message = message
        report.save(update_fields=["message"])
        _apply_status(message, provider_status)
    return report


def _apply_status(message: OutboundMessage, provider_status: str) -> None:
    before, now = message.status, timezone.now()
    if provider_status in {"Delivered", "DELIVERED", "delivered", "read"}:
        message.status = OutboundMessage.Status.DELIVERED
        message.delivered_at = message.delivered_at or now
        if provider_status == "read":
            message.read_at = message.read_at or now
    elif provider_status in TERMINAL_FAILURES:
        message.status = OutboundMessage.Status.FAILED
    message.provider_status_detail = provider_status[:200]
    message.save(
        update_fields=[
            "status", "delivered_at", "read_at", "provider_status_detail", "updated_at",
        ]
    )
    # Not when two hours without delivery already caused a text.
    if (
        provider_status == "failed"
        and message.channel == OutboundMessage.Channel.WHATSAPP
        and before in {OutboundMessage.Status.QUEUED, OutboundMessage.Status.SENT}
    ):
        whatsapp.text_instead(message)
