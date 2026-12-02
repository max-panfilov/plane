# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

import uuid

from django.conf import settings
from django.db import models
from django.db.models import Q


class Estimate(models.Model):
    issue = models.OneToOneField("db.Issue", primary_key=True, on_delete=models.CASCADE, related_name="+")
    seconds = models.PositiveBigIntegerField()


class TimeEntry(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    issue = models.ForeignKey("db.Issue", on_delete=models.CASCADE, related_name="+")
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name="+")
    work_date = models.DateField()
    note = models.TextField(blank=True, default="")
    started_at = models.DateTimeField(null=True)
    stopped_at = models.DateTimeField(null=True)
    seconds = models.PositiveBigIntegerField(null=True)
    deleted_at = models.DateTimeField(null=True)
    created_at = models.DateTimeField(auto_now_add=True)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["author"], condition=Q(seconds__isnull=True), name="studio_one_active_timer"
            ),
            models.CheckConstraint(
                condition=(
                    Q(started_at__isnull=False, stopped_at__isnull=True, seconds__isnull=True, deleted_at__isnull=True)
                    | Q(started_at__isnull=False, stopped_at__isnull=False, seconds__isnull=False)
                    | Q(started_at__isnull=True, stopped_at__isnull=True, seconds__isnull=False)
                ),
                name="studio_valid_time_entry",
            ),
        ]
        indexes = [models.Index(fields=["issue", "-work_date", "-created_at"])]


class Revision(models.Model):
    entry = models.ForeignKey(TimeEntry, on_delete=models.CASCADE, related_name="revisions")
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name="+")
    at = models.DateTimeField(auto_now_add=True)
    actor_label = models.CharField(max_length=255, default="")
    action = models.CharField(max_length=24)
    version = models.PositiveIntegerField()
    before = models.JSONField(null=True)
    after = models.JSONField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=["entry", "version"], name="studio_unique_entry_revision")]


class Mutation(models.Model):
    """Deduplicate lost responses without replaying another user's result."""

    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    key = models.UUIDField()
    fingerprint = models.CharField(max_length=64)
    result = models.JSONField(default=dict)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["actor", "key"], name="studio_time_operation")]
