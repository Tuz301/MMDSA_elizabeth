"""
What a mentor mother should do next, one line for each child.

A line gives the Baby Code, the action and the day. It never gives a name, a
result or a clinical word. She knows which family a code belongs to, and a
stranger who reads her phone does not.

An alert stays open after the work behind it is done, so an alert alone is not a
reason to send somebody. Each line is written from the record as it is now. A
family that has come, moved away or lost the child is never on the list.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import date

from django.utils import timezone

from apps.alerts.models import Alert, AlertType, Severity
from apps.eid.models import ArtLinkage, EidAppointment, EidSample
from apps.registry.models import Client, Infant, MentorMother
from apps.visits.models import HomeVisit


@dataclass(frozen=True)
class Task:
    text: str
    urgent: bool
    #: The family it is about, for the phone app. Never part of a message.
    client_code: str = ""
    baby_code: str = ""


#: The most urgent first. One child gets one line, so the first one wins. A
#: result nobody has seen comes before everything: until the supervisor has read
#: it, a visit could tell the family something that is not confirmed.
_ORDER = [
    AlertType.POSITIVE_RESULT_UNACKNOWLEDGED,
    AlertType.ART_LINKAGE_OVERDUE,
    AlertType.EID_APPOINTMENT_MISSED,
    AlertType.EID_APPOINTMENT_DUE,
    AlertType.SYNC_BACKLOG,
    AlertType.VISIT_FLAGGED_FOR_REVIEW,
]
REMIND_DAYS_BEFORE = 3
_STILL_FOLLOWED = {
    Infant.Outcome.IN_FOLLOW_UP,
    Infant.Outcome.HIV_POSITIVE_NOT_LINKED,
    Infant.Outcome.LOST_TO_FOLLOW_UP,
}
_LEFT = {Client.Status.TRANSFERRED, Client.Status.EXITED}


def day(value: date) -> str:
    return f"{value:%a} {value.day} {value:%B}"


def _infant_task(alert: Alert, subject, today: date) -> tuple[Infant, str] | None:
    if isinstance(subject, EidSample):
        if subject.result != EidSample.Result.POSITIVE or subject.result_acknowledged_at:
            return None
        return subject.appointment.infant, (
            "URGENT. Call your supervisor today, before you contact the family."
        )
    if isinstance(subject, ArtLinkage):
        if subject.status != ArtLinkage.Status.PENDING:
            return None
        return subject.infant, (
            "URGENT. Visit the family today. Ask what stops them from coming, and "
            "tell your supervisor."
        )
    if isinstance(subject, EidAppointment):
        if subject.status in {EidAppointment.Status.ATTENDED, EidAppointment.Status.CANCELLED}:
            return None
        due = subject.due_date
        # A new day was agreed, and it is not near yet.
        if (due - today).days > REMIND_DAYS_BEFORE:
            return None
        if subject.status == EidAppointment.Status.MISSED or (
            alert.alert_type == AlertType.EID_APPOINTMENT_MISSED and due < today
        ):
            action = f"did not come on {day(due)}. Visit the family and agree a new day."
        elif due < today:
            action = f"the appointment was on {day(due)}. Ask the family if they went."
        elif due == today:
            action = "the appointment is TODAY. Call the family now and make sure they go."
        else:
            action = (
                f"the appointment is on {day(due)}. Remind the family, and ask if "
                f"they can come."
            )
        return subject.infant, action
    return None


_SUBJECTS = {
    "eid.EidSample": EidSample.objects.select_related("appointment__infant__mother"),
    "eid.ArtLinkage": ArtLinkage.objects.select_related("infant__mother"),
    "eid.EidAppointment": EidAppointment.objects.select_related("infant__mother"),
    "visits.HomeVisit": HomeVisit.objects.all(),
}


def tasks_for(mentors: list[MentorMother]) -> dict:
    """The current tasks of each mentor mother, the most urgent first."""
    alerts = list(
        Alert.objects.filter(
            assigned_mentor_mother__in=mentors,
            status__in=[Alert.Status.OPEN, Alert.Status.ESCALATED],
            alert_type__in=_ORDER,
        ).order_by("acknowledge_by", "raised_at")
    )
    alerts.sort(key=lambda alert: _ORDER.index(alert.alert_type))

    wanted = defaultdict(set)
    for alert in alerts:
        wanted[alert.subject_type].add(alert.subject_id)
    subjects = {
        (label, row.pk): row
        for label, rows in _SUBJECTS.items()
        for row in rows.filter(pk__in=wanted[label])
    }
    holding = set(
        HomeVisit.objects.filter(
            mentor_mother__in=mentors, server_received_at__isnull=True
        ).values_list("mentor_mother_id", flat=True)
    )

    today = timezone.localdate()
    found: dict = defaultdict(list)
    seen = set()
    for alert in alerts:
        mentor_id = alert.assigned_mentor_mother_id
        subject = subjects.get((alert.subject_type, alert.subject_id))
        if alert.alert_type == AlertType.SYNC_BACKLOG:
            if mentor_id not in holding:
                continue
            about, codes = "phone", {}
            text = (
                "Your phone holds records that are not sent yet. Open MMDSA where "
                "you have network."
            )
        elif isinstance(subject, HomeVisit):
            if not subject.flagged_for_review or subject.reviewed_at:
                continue
            about, codes = subject.pk, {}
            text = f"Your visit on {day(subject.visit_date)}: talk to your supervisor about it."
        else:
            result = _infant_task(alert, subject, today)
            if result is None:
                continue
            infant, action = result
            if infant.outcome not in _STILL_FOLLOWED or infant.mother.status in _LEFT:
                continue
            about, text = infant.pk, f"{infant.baby_code}: {action}"
            codes = {"client_code": infant.mother.client_code, "baby_code": infant.baby_code}
        if (mentor_id, about) in seen:
            continue
        seen.add((mentor_id, about))
        urgent = alert.severity == Severity.CRITICAL
        found[mentor_id].append(Task(text, urgent=urgent, **codes))
    return found
