"""
Base viewsets that route every queryset through the scoping layer.

A viewset that inherits from these cannot forget row scoping. get_queryset is
the single point every list, retrieve and object-level action passes through,
so a subject outside the caller's scope produces a 404, not a 403 that
confirms the row exists.

No API endpoint exposes DELETE. Removal is a soft delete and an administrative
act done in the Django admin, where the audit middleware already records it.
PUT is also absent: a full replace invites a client to resubmit server-owned
fields, and every partial change PATCH covers.
"""

from __future__ import annotations

from rest_framework import viewsets

from apps.accounts.permissions import IsActiveHealthWorker
from apps.accounts.scoping import scope_queryset


class LockedObjectMixin:
    def get_locked_object(self):
        """
        The object, locked until the transaction ends.

        Use it inside transaction.atomic for every action that reads a state
        and then changes it. Two supervisors who acknowledge the same result at
        the same moment would otherwise both pass the "not yet acknowledged"
        check, and the second would overwrite a timestamp that must be written
        once.
        """
        pk = self.get_object().pk
        return self.get_queryset().select_for_update(of=("self",)).get(pk=pk)


class ScopedModelViewSet(LockedObjectMixin, viewsets.ModelViewSet):
    permission_classes = [IsActiveHealthWorker]
    http_method_names = ["get", "post", "patch", "head", "options"]

    def get_queryset(self):
        return scope_queryset(super().get_queryset(), self.request.user)


class ScopedReadOnlyModelViewSet(LockedObjectMixin, viewsets.ReadOnlyModelViewSet):
    permission_classes = [IsActiveHealthWorker]

    def get_queryset(self):
        return scope_queryset(super().get_queryset(), self.request.user)
