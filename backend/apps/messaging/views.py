"""Messaging read endpoints and template administration. Messages are created
only by the engine and the gateway; the API observes the delivery evidence."""

from __future__ import annotations

from datetime import timedelta

import django_filters
from django.db.models import Count, Q
from django.utils import timezone
from drf_spectacular.utils import extend_schema
from rest_framework import viewsets
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.generics import GenericAPIView
from rest_framework.response import Response

from apps.accounts.permissions import CanAdministerUsers, IsActiveHealthWorker
from apps.accounts.scoping import scope_queryset
from apps.audit.models import AuditAction
from apps.audit.services import record as audit_record
from apps.common.viewsets import ScopedReadOnlyModelViewSet

from . import whatsapp
from .models import InboundMessage, MessageTemplate, OutboundMessage, ReminderSchedule
from .serializers import (
    InboundMessageSerializer,
    MessageTemplateSerializer,
    OutboundMessageDetailSerializer,
    OutboundMessageSerializer,
    RemindersSerializer,
    SwitchSerializer,
)


class OutboundMessageFilter(django_filters.FilterSet):
    awaiting_reply = django_filters.BooleanFilter(method="filter_awaiting_reply")

    class Meta:
        model = OutboundMessage
        fields = {
            "channel": ["exact"],
            "status": ["exact"],
            "facility": ["exact"],
            "recipient_kind": ["exact"],
            "template_key": ["exact"],
            "expects_reply": ["exact"],
            "alert": ["exact"],
            "queued_at": ["gte", "lte"],
        }

    def filter_awaiting_reply(self, queryset, name, value):
        if value is True:
            return queryset.filter(
                expects_reply=True, reply_received_at__isnull=True
            )
        return queryset


class OutboundMessageViewSet(ScopedReadOnlyModelViewSet):
    queryset = OutboundMessage.objects.select_related("facility", "alert")
    serializer_class = OutboundMessageSerializer
    filterset_class = OutboundMessageFilter
    ordering_fields = ["queued_at", "sent_at"]

    def get_serializer_class(self):
        if self.action == "retrieve":
            return OutboundMessageDetailSerializer
        return OutboundMessageSerializer

    def get_queryset(self):
        queryset = super().get_queryset()
        if self.action == "retrieve":
            queryset = queryset.prefetch_related("delivery_reports")
        return queryset


class InboundMessageViewSet(ScopedReadOnlyModelViewSet):
    queryset = InboundMessage.objects.select_related(
        "mentor_mother", "matched_message", "matched_alert"
    )
    serializer_class = InboundMessageSerializer
    filterset_fields = ["parse_status", "mentor_mother"]
    ordering_fields = ["received_at"]


class MessageTemplateViewSet(viewsets.ModelViewSet):
    """Templates are configuration: readable by every active worker so anyone
    can predict what a message will say, changed only by the admin tier, and
    retired with is_active rather than deleted, because sent messages still
    reference them."""

    queryset = MessageTemplate.objects.all()
    serializer_class = MessageTemplateSerializer
    http_method_names = ["get", "post", "patch", "head", "options"]
    filterset_fields = ["key", "language", "is_active"]

    def get_permissions(self):
        if self.request.method in ("GET", "HEAD", "OPTIONS"):
            return [IsActiveHealthWorker()]
        return [IsActiveHealthWorker(), CanAdministerUsers()]


class RemindersView(GenericAPIView):
    """What the automatic reminders say, when they ran, and what became of them."""

    permission_classes = [IsActiveHealthWorker]
    serializer_class = RemindersSerializer

    def get(self, request):
        schedules = {row.key: row for row in ReminderSchedule.objects.all()}
        week = scope_queryset(OutboundMessage.objects.all(), request.user).filter(
            queued_at__gte=timezone.now() - timedelta(days=7)
        )
        by_whatsapp = Q(template_key__in=whatsapp.REMINDERS)
        counts = week.aggregate(
            sent=Count("id", filter=by_whatsapp & Q(sent_at__isnull=False)),
            delivered=Count("id", filter=by_whatsapp & Q(status="DELIVERED")),
            texted_instead=Count("id", filter=Q(template_key="tasks_waiting")),
        )
        return Response(
            {
                "connected": whatsapp.is_connected(),
                "may_switch": request.user.may_administer_users,
                "reminders": [
                    {
                        "key": key,
                        "name": reminder["name"],
                        "time": f"{reminder['hour']:02d}:{reminder['minute']:02d}",
                        "text": whatsapp.render(key, {"tasks": whatsapp.in_words(3)}),
                        "on": schedules[key].is_active if key in schedules else True,
                        "last_run_at": getattr(schedules.get(key), "last_run_at", None),
                    }
                    for key, reminder in whatsapp.REMINDERS.items()
                ],
                **counts,
            }
        )


class ReminderSwitchView(GenericAPIView):
    """Stop or start one automatic reminder, for every site."""

    permission_classes = [IsActiveHealthWorker, CanAdministerUsers]
    serializer_class = SwitchSerializer

    def patch(self, request, key):
        if key not in whatsapp.REMINDERS:
            raise NotFound
        data = self.get_serializer(data=request.data)
        data.is_valid(raise_exception=True)
        on = data.validated_data["on"]
        row, _ = ReminderSchedule.objects.update_or_create(key=key, defaults={"is_active": on})
        audit_record(
            action=AuditAction.CONFIG_CHANGE, obj=row, object_reference=key,
            fields=["is_active"], justification=f"Reminder switched {'on' if on else 'off'}.",
        )
        return Response({"on": on})


class MyRemindersView(GenericAPIView):
    """A mentor mother starts or stops her own WhatsApp reminders."""

    permission_classes = [IsActiveHealthWorker]
    serializer_class = SwitchSerializer

    @extend_schema(responses=SwitchSerializer)
    def patch(self, request):
        profile = getattr(request.user, "mentor_mother_profile", None)
        if profile is None:
            raise PermissionDenied("Only a mentor mother gets these reminders.")
        data = self.get_serializer(data=request.data)
        data.is_valid(raise_exception=True)
        on = data.validated_data["on"]
        whatsapp.set_agreement(profile, on, by_herself=True, how="She chose it in MMDSA.")
        return Response({"on": on})
