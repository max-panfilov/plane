# Copyright (c) Studio fork contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from decimal import Decimal
from zoneinfo import ZoneInfo

from django.db import transaction
from django.db.models import Sum
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from plane.app.views.base import BaseAPIView

from .models import Estimate, Revision, TimeEntry
from .services import (
    Conflict, active_data, active_entry, audit, begin_operation, check_expected, current_for_write,
    entry_data, finish, get_issue_access, issue_access, name,
)


class EntryInput(serializers.Serializer):
    date = serializers.DateField()
    seconds = serializers.IntegerField(min_value=0, max_value=2147483647)
    note = serializers.CharField(allow_blank=True, max_length=4000)


def page_rows(rows, request):
    offset = serializers.IntegerField(min_value=0, max_value=2147483600).run_validation(request.query_params.get("offset", 0))
    batch = list(rows[offset:offset + 31])
    return batch[:30], offset + 30 if len(batch) > 30 else None


class ClockView(BaseAPIView):
    def get(self, request):
        entry = active_entry(request.user)
        if entry and not issue_access(request.user, entry.issue)[1]:
            entry = None
        return Response({"active": active_data(entry), "server_time": timezone.now()})

    @transaction.atomic
    def post(self, request):
        if request.data.get("action") != "stop":
            raise ValidationError("Expected stop.")
        if begin_operation(request):
            now = timezone.now()
            entry = current_for_write(request.user, now)
            if entry:
                check_expected(entry, request.data.get("expected"))
                finish(entry, now, request.user, "stop")
            elif not request.data.get("expected"):
                raise Conflict()
        return Response({"ok": True})


class IssueTimeView(BaseAPIView):
    def get(self, request, slug, project_id, pk):
        issue, editable = get_issue_access(request, slug, project_id, pk)
        if request.query_params.get("history") == "1":
            records, following = page_rows(
                Revision.objects.filter(entry__issue=issue).select_related("actor").order_by("-at", "-id"), request
            )
            return Response({"history": [
                {"id": row.pk, "action": row.action, "at": row.at, "actor": name(row.actor),
                 "before": row.before, "after": row.after} for row in records
            ], "next": following})
        finished = TimeEntry.objects.filter(issue=issue, deleted_at__isnull=True, seconds__isnull=False)
        records, following = page_rows(finished.select_related("author").order_by("-work_date", "-created_at", "-id"), request)
        return Response({
            "key": f"{issue.project.identifier}-{issue.sequence_id}",
            "estimate_seconds": Estimate.objects.filter(issue=issue).values_list("seconds", flat=True).first(),
            "total_seconds": finished.aggregate(total=Sum("seconds", default=0))["total"],
            "editable": editable, "entries": [entry_data(row) for row in records], "next": following,
        })

    @transaction.atomic
    def post(self, request, slug, project_id, pk):
        fresh = begin_operation(request)
        issue, _ = get_issue_access(request, slug, project_id, pk, write=True)
        if fresh:
            self.apply(request, issue)
        return Response({"ok": True})

    def apply(self, request, issue):
        data = request.data
        action = data.get("action")
        if action == "estimate":
            if data.get("hours", "") is None:
                Estimate.objects.filter(issue=issue).delete()
            else:
                hours = serializers.DecimalField(max_digits=8, decimal_places=2, min_value=Decimal(0)).run_validation(
                    str(data.get("hours", "")).replace(",", ".")
                )
                Estimate.objects.update_or_create(issue=issue, defaults={"seconds": int(hours * 3600)})
            return

        now = timezone.now()
        if action == "start":
            old = current_for_write(request.user, now)
            check_expected(old, data.get("expected"))
            if old and old.issue_id == issue.pk:
                return
            if old:
                finish(old, now, request.user, "switch")
            entry = TimeEntry.objects.create(issue=issue, author=request.user, started_at=now,
                work_date=now.astimezone(ZoneInfo(request.user.user_timezone)).date())
            audit(entry, request.user, "start")
            return

        if action not in ("manual", "edit", "delete"):
            raise ValidationError("Unknown time operation.")
        if action != "delete":
            fields = EntryInput(data=data)
            fields.is_valid(raise_exception=True)
            values = fields.validated_data
            if action == "manual" and not values["seconds"]:
                raise ValidationError("Enter a positive duration.")
        if action == "manual":
            entry = TimeEntry.objects.create(issue=issue, author=request.user, work_date=values["date"],
                                            seconds=values["seconds"], note=values["note"])
            audit(entry, request.user, "manual")
            return
        entry_id = serializers.UUIDField().run_validation(data.get("entry_id"))
        entry = get_object_or_404(TimeEntry.objects.select_for_update(), pk=entry_id, issue=issue,
                                  seconds__isnull=False, deleted_at__isnull=True)
        if entry.version != data.get("version"):
            raise Conflict("This entry was changed by another editor.")
        before = entry_data(entry)
        if action == "delete":
            entry.deleted_at = now
        else:
            entry.work_date, entry.seconds, entry.note = values["date"], values["seconds"], values["note"]
        entry.version += 1
        entry.save()
        audit(entry, request.user, action, before)
