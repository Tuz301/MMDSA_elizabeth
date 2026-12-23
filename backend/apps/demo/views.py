"""Demonstration sign-in, and the nightly reload that the scheduler calls."""

from __future__ import annotations

import hmac
import os

from django.core.management import call_command
from django.http import JsonResponse
from django.views.decorators.http import require_GET
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import Role

from .auth import issue_token


class DemoSessionSerializer(serializers.Serializer):
    role = serializers.ChoiceField(choices=Role.choices)


class DemoSessionView(APIView):
    authentication_classes: list = []
    permission_classes: list = []

    @extend_schema(request=DemoSessionSerializer, responses={200: dict})
    def post(self, request):
        serializer = DemoSessionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        return Response({"token": issue_token(Role(serializer.validated_data["role"]))})


@require_GET
def reset(request):
    """Reload the made-up data. Refuses every caller while the secret is unset."""
    secret = os.environ.get("CRON_SECRET", "")
    supplied = request.headers.get("Authorization", "")
    if not secret or not hmac.compare_digest(
        supplied.encode(), f"Bearer {secret}".encode()
    ):
        return JsonResponse({"detail": "Not permitted."}, status=401)
    call_command("seed_demo")
    return JsonResponse({"status": "reloaded"})
