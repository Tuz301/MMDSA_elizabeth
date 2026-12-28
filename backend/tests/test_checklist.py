"""Faults found by running the 2026 systems checklist against the code."""

from __future__ import annotations

import json
import logging
import threading
import uuid

import pytest
from django.core.cache import cache
from django.db import connection
from django.test import Client as HttpClient
from django.utils import timezone

from apps.common.logs import JsonFormatter


@pytest.fixture(autouse=True)
def _clean_counts():
    cache.clear()
    yield
    cache.clear()


def test_the_load_balancer_is_answered_by_address_and_over_http(settings):
    settings.ALLOWED_HOSTS = ["api.example.org"]
    settings.SECURE_SSL_REDIRECT = True
    client = HttpClient()
    assert client.get("/api/v1/health/", headers={"host": "10.40.4.17:8000"}).status_code == 200
    # Only the health path is exempt.
    assert client.get("/api/v1/alerts/", headers={"host": "10.40.4.17:8000"}).status_code == 400
    assert client.get("/api/v1/alerts/", headers={"host": "api.example.org"}).status_code == 301


def test_a_log_line_is_one_json_object():
    try:
        raise ValueError('bad "value"')
    except ValueError:
        import sys

        record = logging.LogRecord("x", logging.ERROR, "", 0, 'Lost "visit"\n1', (), sys.exc_info())
    line = JsonFormatter().format(record)
    assert "\n" not in line
    entry = json.loads(line)
    assert entry["message"] == 'Lost "visit"\n1'
    assert "ValueError" in entry["exception"]


@pytest.mark.django_db
def test_the_sync_limit_applies(api_client, monkeypatch):
    from rest_framework.throttling import ScopedRateThrottle

    monkeypatch.setattr(
        ScopedRateThrottle, "THROTTLE_RATES", {"sync": "2/hour", "user": "1000/hour"}
    )
    codes = [
        api_client.post("/api/v1/visits/sync/push/", {"visits": []}, format="json").status_code
        for _ in range(3)
    ]
    assert codes == [200, 200, 429]
    assert api_client.get("/api/v1/visits/sync/pull/").status_code == 429


@pytest.mark.django_db
def test_a_forged_address_neither_escapes_a_limit_nor_enters_the_audit_trail(
    api_client, client_row, monkeypatch
):
    from apps.audit.models import AuditLog
    from apps.messaging.webhooks import TermiiWebhookThrottle

    monkeypatch.setattr(TermiiWebhookThrottle, "THROTTLE_RATES", {"inbound_sms": "2/hour"})
    codes = [
        HttpClient().post(
            "/api/v1/messaging/webhooks/termii/", b"{}", content_type="application/json",
            headers={"x-forwarded-for": f"9.9.9.{n}, 1.2.3.4"},
        ).status_code
        for n in range(3)
    ]
    assert codes == [401, 401, 429]

    api_client.get("/api/v1/registry/clients/", HTTP_X_FORWARDED_FOR="9.9.9.9, 1.2.3.4")
    assert AuditLog.objects.latest("occurred_at").ip_address == "1.2.3.4"
    # A value that is not an address must not fail the request.
    assert api_client.get(
        "/api/v1/registry/clients/", HTTP_X_FORWARDED_FOR="nonsense"
    ).status_code == 200


@pytest.mark.django_db
def test_one_bad_record_does_not_block_a_handset(api_client):
    response = api_client.post(
        "/api/v1/visits/sync/push/",
        {"visits": [{"id": "not-a-uuid"}, "not-an-object", {}]},
        format="json",
    )
    assert response.status_code == 200
    assert len(response.data["rejected"]) == 3


@pytest.mark.django_db
def test_a_repeated_registration_creates_one_infant(api_client, client_row, programme_settings):
    from apps.eid.models import EidAppointment
    from apps.registry.models import Infant

    body = {
        "id": str(uuid.uuid4()), "mother": client_row.client_code,
        "facility": str(client_row.facility_id),
        "date_of_birth": str(timezone.localdate()), "sex": "F",
    }
    url = "/api/v1/registry/infants/"
    first, second = (api_client.post(url, body, format="json") for _ in range(2))
    assert (first.status_code, second.status_code) == (201, 200)
    assert first.data["baby_code"] == second.data["baby_code"]
    assert Infant.objects.count() == 1
    assert EidAppointment.objects.count() == 4

    # A twin has another id. An id in use for other details is refused.
    assert api_client.post(url, {**body, "id": str(uuid.uuid4())}, format="json").status_code == 201
    assert api_client.post(url, {**body, "date_of_birth": "2026-01-01"}, format="json").status_code == 409
    assert api_client.post(url, {**body, "id": "nonsense"}, format="json").status_code == 400


def make_alert(facility, **fields):
    from apps.alerts.models import Alert, AlertRule

    rule, _ = AlertRule.objects.get_or_create(
        alert_type="POS_UNACK", defaults={"severity": "CRITICAL", "threshold_value": 2}
    )
    return Alert.objects.create(**{
        "rule": rule, "alert_type": "POS_UNACK", "severity": "CRITICAL", "facility": facility,
        "subject_type": "registry.Facility", "subject_id": facility.pk, "title": "t",
        "deduplication_key": uuid.uuid4().hex[:20], "acknowledge_by": timezone.now(), **fields,
    })


@pytest.mark.django_db
def test_an_escalated_alert_cannot_be_resolved_without_acknowledgement(api_client, facility):
    alert = make_alert(facility, status="ESCALATED")
    url = f"/api/v1/alerts/{alert.pk}/"
    assert api_client.post(url + "resolve/", {"note": "x"}, format="json").status_code == 409
    api_client.post(url + "acknowledge/")
    assert api_client.post(url + "resolve/", {"note": "x"}, format="json").status_code == 200
    api_client.post(url + "resolve/", {"note": "rewritten"}, format="json")
    alert.refresh_from_db()
    assert alert.resolution_note == "x"


@pytest.mark.django_db
def test_an_alert_inside_its_deadline_is_not_counted_as_missed(api_client, facility):
    now = timezone.now()
    deadline = now + timezone.timedelta(hours=1)
    make_alert(facility, status="ACKNOWLEDGED", acknowledged_at=now, acknowledge_by=deadline)
    make_alert(facility, status="OPEN", acknowledge_by=deadline)
    figures = api_client.get("/api/v1/metrics/summary/").data["alerts"]
    assert (figures["raised"], figures["due"], figures["sla_compliance_pct"]) == (2, 1, 100.0)


@pytest.mark.django_db
def test_a_page_of_names_costs_one_audit_insert(
    api_client, facility, client_row, django_assert_max_num_queries
):
    from apps.audit.models import AuditLog
    from apps.registry.models import Client

    for n in range(20):
        Client.objects.create(facility=facility, client_code=f"CL-{n}", full_name="A Name")
    with django_assert_max_num_queries(10):
        response = api_client.get("/api/v1/registry/clients/?limit=50")
    assert response["Cache-Control"] == "no-store"
    assert AuditLog.objects.filter(action="IDENTIFIER_REVEALED").count() == 21


@pytest.mark.django_db
def test_no_name_leaves_without_its_audit_record(api_client, client_row, monkeypatch):
    from django.db import DatabaseError

    from apps.audit.models import AuditLog

    def refuse(*args, **kwargs):
        raise DatabaseError("no space")

    monkeypatch.setattr(AuditLog.objects, "bulk_create", refuse)
    api_client.raise_request_exception = False
    response = api_client.get("/api/v1/registry/clients/")
    assert response.status_code == 500
    assert b"Test Client" not in response.content


@pytest.mark.django_db(transaction=True)
@pytest.mark.skipif(connection.vendor != "postgresql", reason="SQLite has no row locks")
def test_two_simultaneous_acknowledgements_write_one_time(supervisor, sample_factory, monkeypatch):
    from django.db import connections
    from rest_framework.test import APIClient

    from apps.eid import views

    sample = sample_factory(entered_hours_ago=2)
    stamps, gate = [], threading.Barrier(2)

    class Clock:
        def __getattr__(self, name):
            return getattr(timezone, name)

        def now(self):
            try:
                gate.wait(1)  # Hold the first writer here to let the second catch up.
            except threading.BrokenBarrierError:
                pass
            stamps.append(1)
            return timezone.now()

    monkeypatch.setattr(views, "timezone", Clock())

    def acknowledge():
        client = APIClient()
        client.force_authenticate(supervisor)
        client.post(f"/api/v1/eid/samples/{sample.pk}/acknowledge/")
        connections.close_all()

    threads = [threading.Thread(target=acknowledge) for _ in range(2)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert len(stamps) == 1


def test_a_redis_fault_is_a_cache_miss():
    from apps.common.cache import FailOpenRedisCache

    dead = FailOpenRedisCache("redis://127.0.0.1:1/0", {"OPTIONS": {"socket_connect_timeout": 1}})
    dead.set("k", 1)
    assert dead.get("k", "missing") == "missing"


def test_a_silent_gateway_is_a_gateway_fault(settings):
    import socket

    from apps.messaging import gateway

    with socket.socket() as silent:
        silent.bind(("127.0.0.1", 0))
        silent.listen(1)
        settings.TERMII = {
            **settings.TERMII, "API_KEY": "x", "SENDER_ID": "Neutral", "TIMEOUT_SECONDS": 0.3,
            "BASE_URL": f"http://127.0.0.1:{silent.getsockname()[1]}",
        }
        with pytest.raises(gateway.GatewayError, match="Could not reach"):
            gateway._post_to_termii("+2348010000000", "text")
