"""
Facility by month counts, for the analytics page.

The endpoint returns numerators and denominators and nothing derived from
them. The page computes every rate, limit and fit itself, so a reader can
always trace a point back to the two counts behind it.

The current month is left out. A part-month reads as a collapse in every
series, and it would pull the end of the fitted trend down.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import date, timedelta

from django.conf import settings
from django.db.models import Count, Q
from django.db.models.functions import TruncMonth
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from apps.accounts.permissions import IsActiveHealthWorker
from apps.accounts.scoping import scope_queryset
from apps.eid.models import ArtLinkage, EidAppointment, EidSample
from apps.registry.models import Facility
from apps.visits.models import HomeVisit

MONTHS = 24


def _months_before(first_of_month: date, count: int) -> date:
    index = first_of_month.year * 12 + first_of_month.month - 1 - count
    return date(index // 12, index % 12 + 1, 1)


@extend_schema(responses=OpenApiTypes.OBJECT)
@api_view(["GET"])
@permission_classes([IsActiveHealthWorker])
def facility_months(request):
    """GET /api/v1/metrics/facilities/ — the last 24 complete months."""
    user = request.user
    today = timezone.localdate()
    end = today.replace(day=1)
    start = _months_before(end, MONTHS)
    target_days = settings.PROGRAMME.get("LINKAGE_TARGET_DAYS", 14)
    cells: dict[tuple, dict[str, int]] = defaultdict(lambda: defaultdict(int))

    def collect(queryset, date_field: str, facility_field: str, **counts):
        rows = (
            scope_queryset(queryset, user)
            .filter(**{f"{date_field}__gte": start, f"{date_field}__lt": end})
            .annotate(month=TruncMonth(date_field))
            .values("month", facility_field)
            .annotate(**counts)
            .order_by()
        )
        for row in rows:
            cell = cells[(row[facility_field], row["month"])]
            for name in counts:
                cell[name] += row[name]

    collect(
        EidSample.objects.all(), "collected_on", "appointment__infant__facility_id",
        samples=Count("id"),
    )
    collect(
        EidAppointment.objects.exclude(status=EidAppointment.Status.CANCELLED),
        "due_date", "infant__facility_id",
        due=Count("id"),
        attended=Count("id", filter=Q(status=EidAppointment.Status.ATTENDED)),
    )
    collect(
        HomeVisit.objects.all(), "visit_date", "client__facility_id",
        visits=Count("id"),
        verified=Count(
            "id", filter=Q(location_status=HomeVisit.LocationStatus.VERIFIED)
        ),
    )

    # The same cohort rule as the metrics summary: every positive result that
    # has had the whole target period to link, whatever became of it.
    linkages = scope_queryset(ArtLinkage.objects.all(), user).filter(
        triggering_sample__result_issued_on__gte=start,
        triggering_sample__result_issued_on__lt=min(
            end, today - timedelta(days=target_days)
        ),
    )
    for facility_id, issued, started, status in linkages.values_list(
        "infant__facility_id", "triggering_sample__result_issued_on",
        "art_start_date", "status",
    ):
        cell = cells[(facility_id, issued.replace(day=1))]
        cell["positives"] += 1
        cell["linked"] += (
            status == ArtLinkage.Status.STARTED
            and started is not None
            and (started - issued).days <= target_days
        )

    facilities = scope_queryset(
        Facility.objects.select_related("lga__state"), user
    ).order_by("code")
    codes = {facility.id: facility.code for facility in facilities}

    return Response(
        {
            "months": [
                _months_before(end, MONTHS - i).strftime("%Y-%m") for i in range(MONTHS)
            ],
            "linkage_target_days": target_days,
            "location_target_pct": settings.PROGRAMME["LOCATION_VERIFIED_TARGET_PERCENT"],
            "facilities": [
                {
                    "code": f.code, "name": f.name,
                    "lga": f.lga.code, "lga_name": f.lga.name,
                    "state": f.lga.state.code, "state_name": f.lga.state.name,
                }
                for f in facilities
            ],
            "cells": [
                {"facility": codes[facility_id], "month": month.strftime("%Y-%m"), **counts}
                for (facility_id, month), counts in sorted(
                    cells.items(), key=lambda item: (item[0][1], codes[item[0][0]])
                )
            ],
        }
    )
