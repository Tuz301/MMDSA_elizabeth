"""One JSON object per log line, whatever the message holds."""

from __future__ import annotations

import json
import logging
from datetime import datetime, timezone

from django.utils.functional import SimpleLazyObject

from apps.audit.middleware import get_request_context


def _loaded_user_id(request) -> str | None:
    """The user, if one is already loaded. A log line must not cause a query."""
    user = request.__dict__.get("user")
    if isinstance(user, SimpleLazyObject):
        user = getattr(request, "_cached_user", None)
    pk = getattr(user, "pk", None)
    return str(pk) if pk else None


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        entry = {
            "time": datetime.fromtimestamp(record.created, timezone.utc).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        request = getattr(record, "request", None) or get_request_context().get("request")
        if hasattr(request, "path"):
            entry["request_id"] = getattr(request, "request_id", None)
            entry["method"] = request.method
            entry["path"] = request.path
            entry["user_id"] = _loaded_user_id(request)
        for name in ("status", "duration_ms"):
            if hasattr(record, name):
                entry[name] = getattr(record, name)
        if record.exc_info:
            entry["exception"] = self.formatException(record.exc_info)
        return json.dumps(entry, default=str)
