# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Close timers following ordinary lifecycle writes; the beat sweep covers bulk updates."""

from django.db import transaction
from django.db.models.signals import post_save
from django.dispatch import receiver
from django.utils import timezone

from plane.db.models import Issue, Project, ProjectMember, User, Workspace, WorkspaceMember

from .models import TimeEntry
from .services import reconcile


@receiver(post_save, sender=Issue)
@receiver(post_save, sender=Project)
@receiver(post_save, sender=Workspace)
@receiver(post_save, sender=ProjectMember)
@receiver(post_save, sender=WorkspaceMember)
@receiver(post_save, sender=User)
def check_changed_access(sender, instance, created, raw, update_fields, **kwargs):
    if created or raw:
        return
    if update_fields and not set(update_fields).intersection(
        {
            "archived_at",
            "deleted_at",
            "is_active",
            "role",
            "guest_view_all_features",
            "created_by",
            "project",
            "workspace",
        }
    ):
        return
    if sender is Issue:
        filters = {"issue_id": instance.pk}
    elif sender is Project:
        filters = {"issue__project_id": instance.pk}
    elif sender is Workspace:
        filters = {"issue__workspace_id": instance.pk}
    elif sender is ProjectMember:
        filters = {"author_id": instance.member_id, "issue__project_id": instance.project_id}
    elif sender is WorkspaceMember:
        filters = {"author_id": instance.member_id, "issue__workspace_id": instance.workspace_id}
    else:
        filters = {"author_id": instance.pk}
    changed_at = timezone.now()

    def reconcile_after_commit():
        authors = TimeEntry.objects.filter(**filters, seconds__isnull=True, started_at__lte=changed_at).values_list(
            "author_id", flat=True
        )
        for author in authors:
            reconcile(author, changed_at)

    transaction.on_commit(reconcile_after_commit)
