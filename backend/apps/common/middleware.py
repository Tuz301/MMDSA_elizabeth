"""The outermost layer of every request."""

from __future__ import annotations

import logging
import time
import uuid

from django.http import JsonResponse

logger = logging.getLogger("apps.request")

HEALTH_PATH = "/api/v1/health/"


class EdgeMiddleware:
    """
    Answers the load balancer, names each request, and forbids caching.

    The load balancer calls an instance by its private address over plain
    HTTP. Django's host check and HTTPS redirect both refuse that call, so the
    health path must be answered before either of them runs. If it is not, the
    balancer marks every instance unhealthy and the service never starts.
    """

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if request.path == HEALTH_PATH:
            return JsonResponse({"status": "ok"})

        request.request_id = uuid.uuid4().hex
        started = time.monotonic()
        response = self.get_response(request)

        response["X-Request-ID"] = request.request_id
        # A shared facility computer must not keep patient records on disk.
        response.setdefault("Cache-Control", "no-store")
        # The path only. A query string can carry a programme code.
        logger.info(
            "request",
            extra={
                "request": request,
                "status": response.status_code,
                "duration_ms": round((time.monotonic() - started) * 1000),
            },
        )
        return response
