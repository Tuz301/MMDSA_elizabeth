"""
The made-up programme behind the public demonstration.

Nothing here describes a real person, facility or result, and no rate below is
an estimate of anything. The same day always produces the same data. Every name
starts with "Demo", so a screenshot cannot be mistaken for a patient record.

Where the application has a rule, the seed calls the rule: location verdicts,
alerts, escalation and anomalies are all computed by the real code.
"""

from __future__ import annotations

import math
import random
import uuid
from datetime import date, datetime, time, timedelta

from django.core.management import call_command
from django.db import transaction
from django.utils import timezone

from apps.accounts.models import Role, User
from apps.alerts import engine
from apps.alerts.models import Alert, AlertRule
from apps.eid.models import ArtLinkage, EidAppointment, EidSample
from apps.messaging.models import OutboundMessage, ReminderSchedule
from apps.registry.models import (
    Client, Facility, Infant, LocalGovernmentArea, MentorMother, State,
)
from apps.visits.anomaly import run_detection
from apps.visits.models import HomeVisit, SyncBatch

from .auth import DEMO_USERNAMES
from .scrub import MADE_UP_PHONE

SEED = 20260922
BIRTH_MONTHS = 42
FACILITIES = 36
CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # As generate_baby_code.

#: Milestone: share attended at an average facility, share of tests positive.
MILESTONES = {
    "BIRTH": (0.92, 0.030),
    "WEEK_6": (0.86, 0.040),
    "MONTH_9": (0.74, 0.030),
    "MONTH_18": (0.66, 0.020),
}


def _shift(share: float, logit: float) -> float:
    return 1 / (1 + math.exp(-(math.log(share / (1 - share)) + logit)))


class Builder:
    def __init__(self, supervisor: User) -> None:
        self.supervisor = supervisor
        self.rng = random.Random(SEED)
        self.now = timezone.now()
        self.today = timezone.localdate()
        self.codes: set[str] = set()
        self.phones = 0
        self.rows: dict[type, list] = {}

    def new(self, model, **fields):
        row = model(id=uuid.UUID(int=self.rng.getrandbits(128), version=4), **fields)
        self.rows.setdefault(model, []).append(row)
        return row

    def at(self, day: date, hour: int) -> datetime:
        moment = datetime.combine(
            day, time(hour, self.rng.randrange(60)), timezone.get_current_timezone()
        )
        return min(moment, self.now - timedelta(minutes=5))

    def phone(self) -> str:
        self.phones += 1
        return f"{MADE_UP_PHONE}{self.phones:05d}"

    def baby_code(self) -> str:
        while True:
            code = "B" + "".join(self.rng.choice(CODE_ALPHABET) for _ in range(7))
            if code not in self.codes:
                self.codes.add(code)
                return code

    # -- Places and people --------------------------------------------------

    def facilities(self) -> list[Facility]:
        rng = self.rng
        lgas = list(LocalGovernmentArea.objects.select_related("state").order_by("code"))
        chosen = rng.sample(lgas, 26)
        # Ten areas get a second site, so an area is not simply a facility.
        chosen += rng.sample(chosen, FACILITIES - 26)
        chosen.sort(key=lambda lga: lga.code)
        seen: dict[str, int] = {}
        built = []
        for lga in chosen:
            number = seen[lga.code] = seen.get(lga.code, 0) + 1
            facility = self.new(
                Facility, lga=lga, name=f"Demo Health Centre {lga.name} {number}",
                code=f"{lga.code}-{900 + number}",
                level=rng.choices(["PRIMARY", "SECONDARY", "TERTIARY"], [6, 3, 1])[0],
                is_pilot_site=True, has_eid_sample_point=True, has_signed_mou=True,
                pilot_activation_date=self.today - timedelta(days=900),
            )
            facility.volume = min(rng.lognormvariate(0.15, 0.55), 4.0)
            facility.attendance = rng.gauss(0, 0.35)
            facility.linkage = rng.gauss(0, 0.6)
            facility.location = rng.gauss(0, 0.45)
            facility.point = (7.0 + rng.random() * 2, 3.5 + rng.random() * 5)
            facility.mentors = []
            built.append(facility)
        # Two sites sit well outside the rest, so the funnel has something to find.
        ranked = sorted(built, key=lambda f: -f.volume)
        ranked[1].location, ranked[1].linkage = -1.3, -1.6
        ranked[3].location, ranked[3].linkage = 1.2, 1.4
        return built

    def mentors(self, facilities) -> None:
        for facility in facilities:
            for number in (1, 2):
                facility.mentors.append(self.new(
                    MentorMother, facility=facility,
                    staff_code=f"MM-{facility.code}-{number}",
                    full_name=f"Demo Mentor {facility.code}-{number}",
                    phone_number=self.phone(),
                    has_smartphone=number == 1 or self.rng.random() < 0.5,
                    date_engaged=self.today - timedelta(days=1400),
                    training_completed_at=self.today - timedelta(days=880),
                    training_score_percent=self.rng.randint(80, 98),
                ))

    # -- One mother and infant ----------------------------------------------

    def family(self, facility, born: date, number: int) -> None:
        rng = self.rng
        point = tuple(axis + rng.uniform(-0.04, 0.04) for axis in facility.point)
        enrolled = born - timedelta(days=rng.randint(20, 180))
        mother = self.new(
            Client, facility=facility, mentor_mother=rng.choice(facility.mentors),
            client_code=f"CL-{facility.code}-{number:04d}",
            full_name=f"Demo Client {number:04d}", phone_number=self.phone(),
            household_address=f"Demo address {number:04d}",
            household_latitude=round(point[0], 6) if rng.random() < 0.96 else None,
            household_longitude=round(point[1], 6),
            year_of_birth=rng.randint(1984, 2006), pregnancy_stage="PNC",
            date_enrolled=enrolled, art_start_date=enrolled,
            expected_delivery_date=born, consent_given_at=self.at(enrolled, 10),
            consent_form_reference=f"DEMO-CF-{facility.code}-{number:04d}",
            sms_contact_permitted=rng.random() < 0.7,
        )
        if mother.household_latitude is None:
            mother.household_longitude = None
        infant = self.new(
            Infant, mother=mother, facility=facility, baby_code=self.baby_code(),
            given_name=f"Demo Infant {number:04d}", date_of_birth=born,
            sex=rng.choice("FM"), birth_weight_grams=int(rng.gauss(3050, 420)),
            received_nevirapine_prophylaxis=rng.random() < 0.93,
        )
        self.tests(facility, infant)
        self.visits(facility, mother, infant, point)

    def tests(self, facility, infant) -> None:
        from django.conf import settings

        rng, today = self.rng, self.today
        positive = False
        for milestone, weeks in settings.PROGRAMME["EID_SCHEDULE_WEEKS"].items():
            attended_share, positive_share = MILESTONES[milestone]
            due = infant.date_of_birth + timedelta(weeks=weeks)
            appointment = self.new(
                EidAppointment, infant=infant, milestone=milestone, due_date=due
            )
            if positive:
                appointment.status = "CANCELLED"
                continue
            came_on = due + timedelta(days=int(rng.expovariate(1 / 3)))
            if came_on > today:
                continue
            if rng.random() > _shift(attended_share, facility.attendance):
                # Left as scheduled for two weeks, which is when the alert
                # engine should be asking about it.
                if due < today - timedelta(days=14):
                    appointment.status = "MISSED"
                continue
            appointment.status, appointment.attended_date = "ATTENDED", came_on
            positive = self.sample(
                facility, infant, appointment, rng.random() < positive_share
            )
        if (
            not positive
            and infant.date_of_birth < today - timedelta(weeks=86)
            and appointment.status == "ATTENDED"
        ):
            infant.outcome = "NEG_DISCHARGED"

    def sample(self, facility, infant, appointment, positive) -> bool:
        rng, today = self.rng, self.today
        collected = appointment.attended_date
        sample = self.new(
            EidSample, appointment=appointment,
            sample_identifier=f"DBS-{len(self.rows.get(EidSample, [])) + 1:05d}",
            collected_on=collected, laboratory_name="Demo Reference Laboratory",
        )
        dispatched = collected + timedelta(days=rng.randint(0, 3))
        if dispatched <= today:
            sample.dispatched_on = dispatched
        issued = dispatched + timedelta(days=int(rng.lognormvariate(2.5, 0.4)))
        entered = self.at(issued + timedelta(days=int(rng.expovariate(1 / 2.5))), 9)
        if issued >= today or entered.date() < issued:
            return False
        sample.result = "POSITIVE" if positive else "NEGATIVE"
        sample.result_issued_on, sample.result_entered_at = issued, entered
        sample.entered_by = self.supervisor

        relay_hours = rng.lognormvariate(2.0 if positive else 2.9, 0.9)
        seen = entered + timedelta(hours=relay_hours)
        if seen < self.now:
            sample.result_acknowledged_at = seen
            sample.acknowledged_by = self.supervisor
            if seen < self.now - timedelta(days=5):
                sample.caregiver_informed_at = seen + timedelta(hours=30)
        if positive:
            self.linkage(facility, infant, sample, issued, seen)
        return positive

    def linkage(self, facility, infant, sample, issued: date, seen: datetime) -> None:
        rng, today = self.rng, self.today
        linkage = self.new(ArtLinkage, infant=infant, triggering_sample=sample)
        infant.outcome, infant.outcome_recorded_at = "POS_NOT_LINKED", seen
        if seen >= self.now:
            infant.outcome_recorded_at = sample.result_entered_at
            return
        sample.caregiver_informed_at = min(seen + timedelta(hours=20), self.now)
        prompt = rng.random() < _shift(0.74, facility.linkage)
        wait = rng.randint(1, 12) if prompt else rng.randint(18, 70)
        started = max(issued + timedelta(days=wait), seen.date())
        if not prompt and rng.random() < 0.35:
            linkage.status = rng.choice(["REFUSED", "UNREACHABLE"])
            linkage.barrier_note = "Demo note: family travelled, follow-up planned."
        elif started <= today:
            linkage.status, linkage.art_start_date = "STARTED", started
            linkage.regimen, linkage.treating_facility = "Demo regimen", facility
            infant.outcome = "POS_ON_ART"

    def visits(self, facility, mother, infant, point) -> None:
        rng, today = self.rng, self.today
        # A daily count keeps the volume of visits in step with the caseload.
        for _ in range(rng.choices([1, 2, 3, 4], [2, 4, 3, 1])[0]):
            day = infant.date_of_birth + timedelta(days=rng.randint(3, 330))
            if day >= today:
                continue
            in_range = rng.random() < _shift(0.93, facility.location)
            spread = 0.0008 if in_range else 0.02
            fix = rng.random() < 0.975
            taken = self.at(day, rng.randint(9, 16))
            visit = self.new(
                HomeVisit, client=mother, mentor_mother=mother.mentor_mother,
                infant=infant, visit_date=day, result=rng.choices(
                    ["COMPLETED", "ABSENT", "MOVED", "NOT_REACHED"], [86, 9, 2, 3])[0],
                purpose=rng.choice(["ROUTINE", "EID_REMINDER", "POSTNATAL", "MISSED_APPT"]),
                duration_minutes=rng.randint(15, 60),
                latitude=round(point[0] + rng.uniform(-spread, spread), 6) if fix else None,
                longitude=round(point[1] + rng.uniform(-spread, spread), 6) if fix else None,
                location_accuracy_metres=rng.choices([12, 25, 60, 180], [5, 5, 3, 0.4])[0],
                location_captured_at=taken, client_created_at=taken,
                server_received_at=min(
                    taken + timedelta(hours=rng.expovariate(1 / 9)), self.now
                ),
                device_id=f"demo-{mother.mentor_mother.staff_code}",
            )
            visit.evaluate_location(save=False)
            if visit.flagged_for_review and day < today - timedelta(days=21):
                visit.reviewed_at = self.at(day + timedelta(days=4), 11)
                visit.review_outcome = "Demo note: household point corrected."

    # -- History that the engine would have left behind ----------------------

    def history(self) -> None:
        rng = self.rng
        rule = AlertRule.objects.get(alert_type="POS_UNACK")
        for sample in self.rows[EidSample]:
            raised = sample.result_entered_at and (
                sample.result_entered_at + timedelta(hours=rule.threshold_value)
            )
            seen = sample.result_acknowledged_at
            if sample.result != "POSITIVE" or not seen or seen <= raised:
                continue
            infant = sample.appointment.infant
            self.new(
                Alert, rule=rule, alert_type=rule.alert_type, severity=rule.severity,
                status="RESOLVED", facility=infant.facility,
                assigned_mentor_mother=infant.mother.mentor_mother,
                subject_type="eid.EidSample", subject_id=sample.pk,
                deduplication_key=f"POS_UNACK:{sample.pk}",
                title=f"Infant {infant.baby_code} needs immediate follow up",
                raised_at=raised, acknowledge_by=raised + timedelta(hours=4),
                acknowledged_at=seen, acknowledged_by=sample.acknowledged_by,
                acknowledgement_channel="APP", resolved_at=seen,
                resolution_note="The result was acknowledged in the application.",
            )
        for appointment in self.rows[EidAppointment]:
            infant = appointment.infant
            if appointment.status == "ATTENDED":
                kind, lead, title = "EID_DUE", -3, "is due for a test"
            elif appointment.status == "MISSED":
                kind, lead, title = "EID_MISSED", 4, "missed a test appointment"
            else:
                continue
            day = appointment.due_date + timedelta(days=lead)
            if not self.today - timedelta(days=90) <= day < self.today:
                continue
            rule = AlertRule.objects.get(alert_type=kind)
            raised = self.at(day, 7)
            hours = 72 if kind == "EID_DUE" else 24
            seen = raised + timedelta(hours=hours * rng.lognormvariate(-1.1, 0.8))
            if seen >= self.now:
                continue
            self.new(
                Alert, rule=rule, alert_type=kind, severity=rule.severity,
                status="RESOLVED", facility=infant.facility,
                assigned_mentor_mother=infant.mother.mentor_mother,
                subject_type="eid.EidAppointment", subject_id=appointment.pk,
                deduplication_key=f"{kind}:{appointment.pk}",
                title=f"{infant.baby_code} {title}", raised_at=raised,
                acknowledge_by=raised + timedelta(hours=hours), acknowledged_at=seen,
                acknowledged_by=self.supervisor, acknowledgement_channel="APP",
                resolved_at=seen, resolution_note="Demo note: family contacted.",
            )
        # Appointment reminders are the one message the application sends today.
        for appointment in self.rows[EidAppointment]:
            reminded = appointment.due_date - timedelta(days=3)
            if not self.today - timedelta(days=90) <= reminded < self.today:
                continue
            if appointment.status == "CANCELLED":
                continue
            sent = self.at(reminded, 7)
            status = rng.choices(["DELIVERED", "FAILED", "EXPIRED"], [95, 3, 2])[0]
            mentor = appointment.infant.mother.mentor_mother
            appointment.reminder_sent_at, appointment.reminder_count = sent, 1
            self.new(
                OutboundMessage, facility=appointment.infant.facility,
                recipient_kind="MENTOR_MOTHER", recipient_msisdn=mentor.phone_number,
                recipient_reference=mentor.staff_code, template_key="eid_reminder",
                render_arguments={"baby_code": appointment.infant.baby_code},
                status=status, queued_at=sent, sent_at=sent, expects_reply=True,
                delivered_at=sent + timedelta(seconds=9) if status == "DELIVERED" else None,
                reply_received_at=(
                    sent + timedelta(hours=2)
                    if status == "DELIVERED" and rng.random() < 0.7 else None
                ),
            )

    def whatsapp(self, home: Facility) -> None:
        """A week of morning reminders. Nothing here was ever sent."""
        agreed = []
        for mentor in self.rows[MentorMother]:
            if mentor is home.mentors[1]:
                mentor.has_smartphone = True
                mentor.whatsapp_stopped_at = self.at(self.today - timedelta(days=9), 8)
            elif mentor.has_smartphone and (
                mentor is home.mentors[0] or self.rng.random() < 0.8
            ):
                mentor.whatsapp_agreed_at = self.at(self.today - timedelta(days=30), 10)
                agreed.append(mentor)
        for back in range(7, 0, -1):
            day = self.today - timedelta(days=back)
            if day.weekday() == 6:
                continue
            sent = self.at(day, 7).replace(minute=30)
            for mentor in agreed:
                reached = self.rng.random() < 0.93
                fields = {
                    "facility": mentor.facility, "recipient_kind": "MENTOR_MOTHER",
                    "recipient_msisdn": mentor.phone_number,
                    "recipient_reference": mentor.staff_code,
                    "render_arguments": {
                        "summary": f"You have {self.rng.randint(2, 6)} tasks today."
                    },
                }
                self.new(
                    OutboundMessage, channel="WHATSAPP", template_key="tasks_today",
                    status="DELIVERED" if reached else "EXPIRED",
                    queued_at=sent, sent_at=sent,
                    delivered_at=sent + timedelta(seconds=4) if reached else None,
                    **fields,
                )
                if not reached:
                    later = sent + timedelta(hours=2)
                    self.new(
                        OutboundMessage, template_key="tasks_waiting", status="DELIVERED",
                        queued_at=later, sent_at=later,
                        delivered_at=later + timedelta(seconds=9), **fields,
                    )
        last = self.today - timedelta(days=2 if self.today.weekday() == 0 else 1)
        for key, hour, minute in (("tasks_today", 7, 30), ("urgent_tasks", 15, 0)):
            ReminderSchedule.objects.create(
                key=key, last_run_at=self.at(last, hour).replace(minute=minute)
            )

    def worklist(self, home: Facility) -> None:
        """Give the supervisor's own site work waiting, and recent work done."""
        # Each infant's latest test only. An infant has one linkage, and a
        # later negative would contradict the positive written here.
        latest = {}
        for sample in self.rows[EidSample]:
            infant = sample.appointment.infant
            if infant.facility is home:
                latest[infant.id] = sample
        mine = [
            s for s in latest.values()
            if s.result == "NEGATIVE" and s.result_acknowledged_at
            and s.appointment.infant.outcome == "IN_FOLLOW_UP"
        ]
        mine.sort(key=lambda s: s.result_issued_on, reverse=True)

        for sample, hours in zip(mine[:3], (51, 27, 5)):
            entered = self.now - timedelta(hours=hours)
            sample.result, sample.result_entered_at = "POSITIVE", entered
            sample.result_acknowledged_at = sample.acknowledged_by = None
            sample.caregiver_informed_at = None
            sample.result_issued_on = max(
                sample.collected_on, timezone.localdate(entered) - timedelta(days=2)
            )
            infant = sample.appointment.infant
            self.new(ArtLinkage, infant=infant, triggering_sample=sample)
            infant.outcome, infant.outcome_recorded_at = "POS_NOT_LINKED", entered

        settled = [
            s for s in mine[3:]
            if s.result_issued_on < self.today - timedelta(days=20)
        ]
        for sample, hours in zip(settled[:5], (3, 6, 9, 14, 31)):
            sample.result = "POSITIVE"
            seen = sample.result_entered_at + timedelta(hours=hours)
            sample.result_acknowledged_at = seen
            self.linkage(
                home, sample.appointment.infant, sample, sample.result_issued_on, seen
            )

    def cached_position(self, home: Facility) -> None:
        """Four homes, one identical position, yesterday: the anomaly job finds it."""
        yesterday = self.today - timedelta(days=1)
        mentor = home.mentors[0]
        mothers = [
            c for c in self.rows[Client]
            if c.mentor_mother is mentor and c.household_latitude is not None
        ][-4:]
        for hour, mother in enumerate(mothers, start=10):
            taken = self.at(yesterday, hour)
            self.new(
                HomeVisit, client=mother, mentor_mother=mentor, purpose="ROUTINE",
                result="COMPLETED", visit_date=yesterday, duration_minutes=25,
                latitude=mothers[0].household_latitude,
                longitude=mothers[0].household_longitude,
                location_accuracy_metres=15, location_captured_at=taken,
                client_created_at=taken, server_received_at=taken,
                device_id=f"demo-{mentor.staff_code}",
            ).evaluate_location(save=False)


def _accounts() -> dict[Role, User]:
    accounts = {}
    for role, username in DEMO_USERNAMES.items():
        user = User(username=username, role=role, must_change_password=False)
        user.set_unusable_password()
        user.save()
        accounts[role] = user
    return accounts


@transaction.atomic
def load() -> dict[str, int]:
    """Replace everything. Readers see the old data until this commits."""
    call_command("flush", interactive=False, verbosity=0)
    call_command("seed_geography", verbosity=0)
    call_command("seed_programme", verbosity=0)

    accounts = _accounts()
    build = Builder(accounts[Role.FACILITY_SUPERVISOR])
    rng = build.rng
    facilities = build.facilities()
    build.mentors(facilities)

    number = 0
    for back in range(BIRTH_MONTHS * 30, 0, -30):
        month_start = build.today - timedelta(days=back)
        season = 1 + 0.28 * math.cos(2 * math.pi * (month_start.month - 9) / 12)
        # A shared monthly shock: real counts vary more than Poisson allows.
        shock = rng.gammavariate(18, 1 / 18)
        for facility in facilities:
            for _ in range(_poisson(rng, facility.volume * season * shock)):
                number += 1
                born = month_start + timedelta(days=rng.randrange(30))
                build.family(facility, min(born, build.today), number)

    home = max(facilities, key=lambda f: f.volume)
    build.worklist(home)
    build.cached_position(home)
    build.history()
    build.whatsapp(home)

    for model in (
        Facility, MentorMother, Client, Infant, EidAppointment, EidSample,
        ArtLinkage, HomeVisit, Alert, OutboundMessage,
    ):
        model.objects.bulk_create(build.rows[model], batch_size=500)

    scopes = {
        Role.MENTOR_MOTHER: {"facility": home},
        Role.FACILITY_SUPERVISOR: {"facility": home},
        Role.LGA_COORDINATOR: {"lga": home.lga},
        Role.STATE_MANAGER: {"state": State.objects.get(pk=home.lga.state_id)},
    }
    for role, scope in scopes.items():
        for field, value in scope.items():
            setattr(accounts[role], field, value)
        accounts[role].full_clean(exclude=["password"])
        accounts[role].save()
    MentorMother.objects.filter(pk=home.mentors[0].pk).update(
        user=accounts[Role.MENTOR_MOTHER]
    )
    SyncBatch.objects.create(
        device_id=f"demo-{home.mentors[0].staff_code}",
        user=accounts[Role.MENTOR_MOTHER], status="ACCEPTED",
        records_submitted=4, records_accepted=4, app_version="demo",
    )

    # The real jobs, in the order the scheduler runs them.
    run_detection()
    outcome = engine.evaluate_all_rules()
    failed = {k: v for k, v in outcome.items() if not isinstance(v, int)}
    if failed:
        raise RuntimeError(f"Alert rules failed on the made-up data: {failed}")
    # The engine has only just run, so it dates every alert "now". Give the
    # unacknowledged results the date the quarter-hourly run would have given.
    waiting = {
        str(s.pk): s.result_entered_at for s in build.rows[EidSample]
        if s.result == "POSITIVE" and s.result_acknowledged_at is None
        and s.result_entered_at
    }
    for alert in Alert.objects.filter(alert_type="POS_UNACK", status="OPEN"):
        alert.raised_at = waiting[str(alert.subject_id)] + timedelta(hours=2)
        alert.acknowledge_by = alert.raised_at + timedelta(hours=4)
        alert.save(update_fields=["raised_at", "acknowledge_by"])
    engine.escalate_overdue()

    return {model.__name__: len(rows) for model, rows in build.rows.items()}


def _poisson(rng: random.Random, mean: float) -> int:
    limit, count, product = math.exp(-mean), 0, rng.random()
    while product > limit:
        count += 1
        product *= rng.random()
    return count
