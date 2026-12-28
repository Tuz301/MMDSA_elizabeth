"""
The demonstration mode. Run with --ds=config.settings.demo.

These tests load the real made-up programme once and then use it the way a
visitor would, through the API.
"""

import pytest
from django.core.management import call_command
from django.db.models import F
from rest_framework.test import APIClient

ROLES = [
    "MENTOR_MOTHER", "FACILITY_SUPERVISOR", "LGA_COORDINATOR",
    "STATE_MANAGER", "SYSTEM_ADMIN",
]


@pytest.fixture(scope="session")
def django_db_setup(django_db_setup, django_db_blocker):
    from cryptography.fernet import Fernet
    from django.conf import settings

    settings.DATA_PROTECTION["FIELD_ENCRYPTION_KEY"] = Fernet.generate_key().decode()
    with django_db_blocker.unblock():
        call_command("seed_demo", verbosity=0)


pytestmark = pytest.mark.django_db


def enter_as(role: str) -> APIClient:
    client = APIClient()
    token = client.post("/api/v1/demo/session/", {"role": role}).data["token"]
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")
    return client


@pytest.mark.parametrize("role", ROLES)
def test_every_role_can_enter_and_open_every_screen(role):
    client = enter_as(role)
    assert client.get("/api/v1/accounts/me/").data["role"] == role
    paths = ["metrics/summary/", "metrics/facilities/", "alerts/", "visits/records/",
             "visits/anomalies/", "registry/clients/", "registry/infants/",
             "eid/samples/", "eid/appointments/", "eid/linkages/"]
    for path in paths:
        assert client.get(f"/api/v1/{path}").status_code == 200, path


def test_wider_roles_see_more_and_never_see_a_name():
    seen = {r: enter_as(r).get("/api/v1/registry/clients/").data for r in ROLES}
    counts = [seen[r]["count"] for r in ROLES]
    assert counts[0] > 0 and counts == sorted(counts) and counts[0] < counts[-1]
    for role in ("LGA_COORDINATOR", "STATE_MANAGER"):
        assert "full_name" not in seen[role]["results"][0]


def test_a_forged_or_missing_token_is_refused():
    client = APIClient()
    assert client.get("/api/v1/accounts/me/").status_code == 401
    client.credentials(HTTP_AUTHORIZATION="Bearer U1lTVEVNX0FETUlO:x:y")
    assert client.get("/api/v1/accounts/me/").status_code == 401


def test_a_typed_identifier_is_never_stored():
    from apps.registry.models import Client

    client = enter_as("FACILITY_SUPERVISOR")
    me = client.get("/api/v1/accounts/me/").data
    response = client.post("/api/v1/registry/clients/", {
        "facility": me["facility"]["id"], "client_code": "CL-TYPED-1",
        "full_name": "Aisha Realperson", "phone_number": "+2348031234567",
        "household_address": "12 Real Street", "household_latitude": "9.05",
        "household_longitude": "7.49", "consent_given_at": "2026-01-01T09:00:00Z",
        "consent_form_reference": "CF-1",
    }, format="json")
    assert response.status_code == 201, response.data
    row = Client.objects.get(client_code="CL-TYPED-1")
    stored = f"{row.full_name} {row.phone_number} {row.household_address} {row.household_latitude}"
    for typed in ("Aisha", "8031234567", "Real Street", "9.05"):
        assert typed not in stored


def test_one_visitor_cannot_disable_the_shared_accounts():
    admin = enter_as("SYSTEM_ADMIN")
    target = next(u for u in admin.get("/api/v1/accounts/users/").data["results"]
                  if u["role"] == "FACILITY_SUPERVISOR")
    url = f"/api/v1/accounts/users/{target['id']}/disable/"
    assert admin.post(url, {"reason": "x"}).status_code == 403


def test_the_reload_needs_the_secret(monkeypatch):
    client = APIClient()
    monkeypatch.delenv("CRON_SECRET", raising=False)
    assert client.get("/api/v1/demo/reset/", HTTP_AUTHORIZATION="Bearer ").status_code == 401
    monkeypatch.setenv("CRON_SECRET", "s3cret")
    assert client.get("/api/v1/demo/reset/").status_code == 401
    assert client.get("/api/v1/demo/reset/", HTTP_AUTHORIZATION="Bearer wrong").status_code == 401


def test_the_supervisor_has_work_waiting():
    client = enter_as("FACILITY_SUPERVISOR")
    waiting = client.get("/api/v1/metrics/summary/").data["eid_cascade"]
    assert waiting["unacknowledged_positives_now"] >= 3
    sample = client.get("/api/v1/eid/samples/").data["results"][0]
    assert sample["is_unacknowledged_positive"]
    assert client.post(f"/api/v1/eid/samples/{sample['id']}/acknowledge/").status_code == 200


def test_the_made_up_timeline_never_runs_backwards():
    from apps.eid.models import ArtLinkage, EidSample

    s = EidSample.objects.all()
    assert not s.filter(result_issued_on__lt=F("collected_on")).exists()
    assert not s.filter(result_entered_at__date__lt=F("result_issued_on")).exists()
    assert not s.filter(result_acknowledged_at__lt=F("result_entered_at")).exists()
    assert not ArtLinkage.objects.filter(
        art_start_date__lt=F("triggering_sample__result_issued_on")
    ).exists()


def test_facility_counts_agree_with_the_records():
    from apps.eid.models import EidSample
    from apps.visits.models import HomeVisit

    data = enter_as("SYSTEM_ADMIN").get("/api/v1/metrics/facilities/").data
    first, last = data["months"][0], data["months"][-1]
    assert len(data["months"]) == 24

    def total(name):
        return sum(cell.get(name, 0) for cell in data["cells"])

    def expected(model, field, **extra):
        return sum(first <= d.strftime("%Y-%m") <= last
                   for d in model.objects.filter(**extra).values_list(field, flat=True))

    assert total("samples") == expected(EidSample, "collected_on")
    assert total("visits") == expected(HomeVisit, "visit_date")
    assert total("verified") == expected(HomeVisit, "visit_date", location_status="VERIFIED")
    for cell in data["cells"]:
        assert cell.get("linked", 0) <= cell.get("positives", 0)
        assert cell.get("attended", 0) <= cell.get("due", 0)


@pytest.mark.parametrize("days_ahead", [1, 9, 40, 67, 130, 366])
def test_the_nightly_reload_works_on_later_dates(days_ahead, monkeypatch):
    """The data is rebuilt around today, so a date can break it."""
    from datetime import timedelta

    from django.utils import timezone

    later = timezone.now() + timedelta(days=days_ahead)
    monkeypatch.setattr(timezone, "now", lambda: later)
    call_command("seed_demo", verbosity=0)

    summary = enter_as("FACILITY_SUPERVISOR").get("/api/v1/metrics/summary/").data
    assert summary["eid_cascade"]["unacknowledged_positives_now"] == 3
    assert summary["eid_cascade"]["relay_delay_median_hours_positive"] is not None
    assert summary["art_linkage"]["cohort_size"] > 0


def test_the_demonstration_shows_reminders_and_sends_none(monkeypatch):
    from apps.messaging import whatsapp
    from apps.messaging.models import OutboundMessage

    monkeypatch.setattr(whatsapp.urllib.request, "urlopen", lambda *a, **k: 1 / 0)
    before = OutboundMessage.objects.count()
    assert whatsapp.run_reminder("tasks_today")["queued"] == 0
    assert OutboundMessage.objects.count() == before
    page = enter_as("FACILITY_SUPERVISOR").get("/api/v1/messaging/reminders/").json()
    assert page["connected"] is False
    assert page["sent"] > 0


def test_the_position_and_words_of_a_tester_are_never_stored():
    import uuid

    from django.utils import timezone

    from apps.visits.models import HomeVisit

    phone = enter_as("MENTOR_MOTHER")
    family = phone.get("/api/v1/visits/sync/caseload/").json()["clients"][0]["code"]
    visit = str(uuid.uuid4())
    answer = phone.post("/api/v1/visits/sync/push/", {"device_id": "t", "visits": [{
        "id": visit, "client": family, "purpose": "ROUTINE", "result": "COMPLETED",
        "visit_date": str(timezone.localdate()), "notes": "Amina at number 4",
        "latitude": "6.524400", "longitude": "3.379200", "location_accuracy_metres": 12,
    }]}, format="json").json()
    assert answer["accepted"] == [visit]
    stored = HomeVisit.objects.get(pk=visit)
    assert "Amina" not in stored.notes
    assert not str(stored.latitude).startswith("6.5244")
    assert stored.location_status in {"VERIFIED", "NO_FIX"}
