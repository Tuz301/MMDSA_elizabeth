"""The audit trail must name the person who read an identifier."""

import pytest
from rest_framework.test import APIClient

from apps.accounts.authentication import CognitoJWTAuthentication


@pytest.mark.django_db
def test_a_bearer_token_read_is_attributed_to_the_caller(
    supervisor, client_row, monkeypatch
):
    from apps.audit.models import AuditLog

    # Only the token check is stubbed. The request still passes through the
    # real middleware, which is where the attribution used to be lost.
    monkeypatch.setattr(
        CognitoJWTAuthentication, "_decode", lambda self, token: {"sub": supervisor.cognito_sub}
    )
    response = APIClient().get(
        "/api/v1/registry/clients/", HTTP_AUTHORIZATION="Bearer stub"
    )

    assert response.status_code == 200
    entry = AuditLog.objects.get(action="IDENTIFIER_REVEALED")
    assert entry.actor == supervisor
    assert entry.actor_username == supervisor.username


@pytest.mark.django_db
def test_a_visit_reference_fits_the_audit_column(api_client, visit_factory):
    """
    PostgreSQL refuses an over-long value and SQLite stores it, so the home
    visits page failed only on the engine the pilot runs.
    """
    from apps.audit.models import AuditLog

    visit = visit_factory(
        household=(9.0765, 7.3986), reported=(9.0765, 7.3986), accuracy=20
    )
    visit.save()
    assert api_client.get("/api/v1/visits/records/").status_code == 200

    entry = AuditLog.objects.get(object_type="visits.HomeVisit")
    limit = AuditLog._meta.get_field("object_reference").max_length
    assert entry.object_reference == f"{visit.client.client_code} on {visit.visit_date}"
    assert len(entry.object_reference) <= limit
