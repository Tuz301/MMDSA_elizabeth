"""Dispatch, reminders and delivery reconciliation."""

from celery import shared_task


@shared_task(
    name="apps.messaging.tasks.send_message",
    bind=True,
    # dispatch sets the delay between attempts and re-checks the message status
    # before each one.
    max_retries=3,
)
def send_message(self, message_id: str) -> dict:
    from .gateway import dispatch

    return dispatch(message_id, task=self)


@shared_task(name="apps.messaging.tasks.reconcile_delivery_reports")
def reconcile_delivery_reports() -> dict:
    from .gateway import reconcile

    return reconcile()


@shared_task(name="apps.messaging.tasks.send_reminder")
def send_reminder(key: str) -> dict:
    from .whatsapp import run_reminder

    return run_reminder(key)
