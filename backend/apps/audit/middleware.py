"""
Request context for the audit trail.

The acting user is known in the view layer but not in the model layer. This
middleware puts the current request into a context variable so that a signal
handler or a model save can record who acted, without every function having to
pass the request down.

A context variable is used rather than thread local storage because it behaves
correctly under async views and under Celery.
"""

from __future__ import annotations

import contextvars
import ipaddress
from typing import Any

from django.conf import settings

_request_context: contextvars.ContextVar[dict[str, Any] | None] = contextvars.ContextVar(
    "mmdsa_request_context", default=None
)


def get_request_context() -> dict[str, Any]:
    return _request_context.get() or {}


def set_request_context(context: dict[str, Any]) -> None:
    _request_context.set(context)


class AuditContextMiddleware:
    """Records the request, the client address and the request path."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        set_request_context(
            {
                # The request, not its user. A bearer token is checked inside
                # the view, after this line runs, so reading the user here
                # recorded every API caller as anonymous.
                "request": request,
                "ip_address": self._client_ip(request),
                "user_agent": request.META.get("HTTP_USER_AGENT", "")[:300],
                "path": request.path[:200],
                "method": request.method,
                "pending": [],
            }
        )
        try:
            response = self.get_response(request)
            pending = get_request_context()["pending"]
            if pending:
                # One statement for the page, one row per record. If the rows
                # cannot be written the request fails here, so no identifier
                # leaves the server without its audit record.
                from .models import AuditLog

                AuditLog.objects.bulk_create(pending)
            return response
        finally:
            set_request_context({})

    @staticmethod
    def _client_ip(request) -> str | None:
        # Each proxy appends the address it saw, so only the last entries are
        # ours. The first entry is whatever the caller typed: reading it let a
        # caller choose the address the audit trail recorded.
        hops = [h.strip() for h in request.META.get("HTTP_X_FORWARDED_FOR", "").split(",")]
        proxies = settings.REST_FRAMEWORK["NUM_PROXIES"]
        address = hops[-min(proxies, len(hops))] or request.META.get("REMOTE_ADDR")
        try:
            return str(ipaddress.ip_address(address))
        except ValueError:
            return None
