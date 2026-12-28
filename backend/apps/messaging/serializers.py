"""
Messaging serializers.

No serializer in this app carries a telephone number, gated or otherwise. The
recipient is identified by recipient_reference — a staff or client code —
which is what the model stores for exactly this purpose. A supervisor who
needs a number reads it on the MentorMother or Client record, where the
identifier gate applies and the audit trail records the access.
"""

from __future__ import annotations

from rest_framework import serializers

from apps.common.serializers import IdentifierGatedSerializerMixin

from .guards import check_template_placeholders
from .models import InboundMessage, MessageTemplate, OutboundMessage


class DeliveryReportSummarySerializer(serializers.Serializer):
    provider_status = serializers.CharField(read_only=True)
    received_at = serializers.DateTimeField(read_only=True)


class OutboundMessageSerializer(serializers.ModelSerializer):
    delivery_latency_seconds = serializers.FloatField(read_only=True)
    is_awaiting_reply = serializers.BooleanField(read_only=True)

    class Meta:
        model = OutboundMessage
        fields = [
            "id", "channel", "template_key", "alert", "facility", "recipient_kind",
            "recipient_reference", "render_arguments", "body_length",
            "segment_count", "status", "guard_violations",
            "provider_message_id", "provider_status_detail", "cost_naira",
            "queued_at", "sent_at", "delivered_at", "read_at", "attempt_count",
            "last_error", "expects_reply", "reply_received_at",
            "delivery_latency_seconds", "is_awaiting_reply", "created_at",
        ]
        read_only_fields = fields


class OutboundMessageDetailSerializer(OutboundMessageSerializer):
    """The detail view adds the delivery history. The raw provider payload
    stays out of the API; it is audit evidence, readable in the admin."""

    delivery_reports = DeliveryReportSummarySerializer(many=True, read_only=True)

    class Meta(OutboundMessageSerializer.Meta):
        fields = OutboundMessageSerializer.Meta.fields + ["delivery_reports"]
        read_only_fields = fields


class InboundMessageSerializer(IdentifierGatedSerializerMixin, serializers.ModelSerializer):
    # raw_body is stored in clear under the documented justification that a
    # reply is a keyword and a code — but a real person can type anything,
    # including a name. The parsed fields carry everything the wider tiers
    # need; the raw text stays with the roles that may read identifiers.
    identifier_fields = ("raw_body",)

    mentor_mother = serializers.SlugRelatedField(
        slug_field="staff_code", read_only=True
    )

    class Meta:
        model = InboundMessage
        fields = [
            "id", "channel", "received_at", "raw_body", "parse_status",
            "parsed_keyword", "parsed_code", "matched_message",
            "matched_alert", "mentor_mother", "action_taken", "created_at",
        ]
        read_only_fields = fields


class MessageTemplateSerializer(serializers.ModelSerializer):
    class Meta:
        model = MessageTemplate
        fields = [
            "id", "key", "language", "body", "expects_reply",
            "reply_keywords", "is_active", "created_at", "updated_at",
        ]
        read_only_fields = ["id", "created_at", "updated_at"]

    def validate_body(self, value):
        # DRF does not run model clean(), and the guard must hold on the API
        # path too: a template that would insert a name cannot be stored.
        result = check_template_placeholders(value)
        if not result.passed:
            raise serializers.ValidationError(result.violations)
        return value


class SwitchSerializer(serializers.Serializer):
    on = serializers.BooleanField()


class ReminderSerializer(serializers.Serializer):
    key = serializers.CharField()
    name = serializers.CharField()
    time = serializers.CharField(help_text="West Africa Time, Monday to Saturday.")
    text = serializers.CharField(help_text="The wording, with an example number.")
    on = serializers.BooleanField()
    last_run_at = serializers.DateTimeField(allow_null=True)


class RemindersSerializer(serializers.Serializer):
    connected = serializers.BooleanField()
    may_switch = serializers.BooleanField()
    reminders = ReminderSerializer(many=True)
    sent = serializers.IntegerField(help_text="Reminders in the caller's area, 7 days.")
    delivered = serializers.IntegerField()
    texted_instead = serializers.IntegerField()
