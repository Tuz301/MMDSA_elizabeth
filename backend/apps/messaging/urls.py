from django.urls import path
from rest_framework.routers import SimpleRouter

from . import views, webhooks

app_name = "messaging"

router = SimpleRouter()
router.register("outbound", views.OutboundMessageViewSet, basename="outbound")
router.register("inbound", views.InboundMessageViewSet, basename="inbound")
router.register("templates", views.MessageTemplateViewSet, basename="template")

urlpatterns = [
    path("webhooks/termii/", webhooks.termii_webhook, name="termii-webhook"),
    path("webhooks/whatsapp/", webhooks.whatsapp_webhook, name="whatsapp-webhook"),
    path("reminders/", views.RemindersView.as_view(), name="reminders"),
    path("reminders/mine/", views.MyRemindersView.as_view(), name="my-reminders"),
    path("reminders/<str:key>/", views.ReminderSwitchView.as_view(), name="reminder"),
    *router.urls,
]
