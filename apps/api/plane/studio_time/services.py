# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

import hashlib
import json
from uuid import UUID

from django.db import transaction
from django.db.models import F
from django.utils import timezone
from rest_framework.exceptions import APIException, NotFound, PermissionDenied, ValidationError

from plane.app.permissions import ROLE
from plane.db.models import Issue, ProjectMember, User, WorkspaceMember

from .models import Mutation, Revision, TimeEntry


class Conflict(APIException):
    status_code = 409
    default_detail = "Time tracking changed. Refresh and try again."


def issue_access(user, issue):
    """Match Plane project/guest visibility and its creator edit exception."""
    if not user.is_active or issue.deleted_at or issue.project.deleted_at or issue.workspace.deleted_at:
        return False, False
    project_role = (
        ProjectMember.objects.filter(
            project_id=issue.project_id, workspace_id=issue.workspace_id, member=user, is_active=True
        )
        .values_list("role", flat=True)
        .first()
    )
    workspace_role = (
        WorkspaceMember.objects.filter(workspace_id=issue.workspace_id, member=user, is_active=True)
        .values_list("role", flat=True)
        .first()
    )
    if project_role is None or workspace_role is None:
        return False, False
    creator = issue.created_by_id == user.id
    if project_role == ROLE.GUEST.value and not creator and not issue.project.guest_view_all_features:
        return False, False
    editable = project_role in (ROLE.ADMIN.value, ROLE.MEMBER.value) or creator or workspace_role == ROLE.ADMIN.value
    return True, editable


def get_issue_access(request, slug, project_id, pk, *, write=False):
    issues = Issue.objects.select_related("workspace", "project", "state")
    if write:
        issues = issues.select_for_update(of=("self",))
    issue = issues.filter(
        pk=pk, project_id=project_id, workspace__slug=slug, project__workspace_id=F("workspace_id")
    ).first()
    if issue is None:
        raise NotFound()
    visible, editable = issue_access(request.user, issue)
    if not visible:
        raise NotFound()
    loggable = not (
        issue.archived_at
        or issue.project.archived_at
        or issue.is_draft
        or (issue.state and issue.state.group == "triage")
    )
    if write and not (editable and loggable):
        raise PermissionDenied()
    return issue, editable and loggable


def name(user):
    if user is None:
        return None
    return user.display_name or user.first_name or str(user.pk)


def entry_data(entry):
    return {
        "id": str(entry.pk),
        "author": name(entry.author),
        "author_id": str(entry.author_id) if entry.author_id else None,
        "date": entry.work_date.isoformat(),
        "note": entry.note,
        "seconds": entry.seconds,
        "version": entry.version,
        "started_at": entry.started_at.isoformat() if entry.started_at else None,
        "stopped_at": entry.stopped_at.isoformat() if entry.stopped_at else None,
        "deleted": entry.deleted_at is not None,
    }


def audit(entry, actor, action, before=None):
    Revision.objects.create(
        entry=entry,
        actor=actor,
        actor_label=name(actor) or "",
        action=action,
        version=entry.version,
        before=before,
        after=entry_data(entry),
    )


def finish(entry, when, actor, action):
    before = entry_data(entry)
    entry.stopped_at = max(entry.started_at, when)
    entry.seconds = int((entry.stopped_at - entry.started_at).total_seconds())
    entry.version += 1
    entry.save(update_fields=["stopped_at", "seconds", "version"])
    audit(entry, actor, action, before)


def active_entry(user, *, lock=False):
    rows = TimeEntry.objects.filter(author=user, seconds__isnull=True).select_related(
        "issue__project", "issue__workspace", "issue__state", "author"
    )
    if lock:
        rows = rows.select_for_update(of=("self",))
    return rows.first()


def active_data(entry):
    if not entry:
        return None
    issue = entry.issue
    return {
        "id": str(entry.pk),
        "issue_id": str(issue.pk),
        "slug": issue.workspace.slug,
        "key": f"{issue.project.identifier}-{issue.sequence_id}",
        "started_at": entry.started_at.isoformat(),
    }


def begin_operation(request):
    """Called inside atomic(). Serialize commands from different devices for this person."""
    if not isinstance(request.data, dict):
        raise ValidationError("Expected an object.")
    if str(request.data.get("user_id", request.user.pk)) != str(request.user.pk):
        raise PermissionDenied()
    User.objects.select_for_update().only("id").get(pk=request.user.pk)
    try:
        key = UUID(str(request.data.get("operation_id", "")))
    except ValueError:
        raise ValidationError("A valid operation ID is required.")
    fingerprint = hashlib.sha256(json.dumps([request.path, request.data], sort_keys=True).encode()).hexdigest()
    receipt, created = Mutation.objects.get_or_create(
        actor=request.user, key=key, defaults={"fingerprint": fingerprint}
    )
    if receipt.fingerprint != fingerprint:
        raise Conflict("Operation ID already used for a different request.")
    return receipt, created


def closure_reason(user, entry):
    issue = entry.issue
    if issue.deleted_at or issue.project.deleted_at or issue.workspace.deleted_at:
        return "task_removed"
    if issue.archived_at or issue.project.archived_at:
        return "archived"
    if not issue_access(user, issue)[1]:
        return "access_ended"
    return None


def current_for_write(user, now):
    entry = active_entry(user, lock=True)
    reason = closure_reason(user, entry) if entry else None
    if reason:
        finish(entry, now, None, reason)
        return None
    return entry


def check_expected(entry, expected):
    actual = str(entry.pk) if entry else None
    if expected != actual:
        raise Conflict()


@transaction.atomic
def reconcile(author_id, changed_at=None):
    user = User.objects.select_for_update().filter(pk=author_id).first()
    if user is None:
        for orphan in TimeEntry.objects.select_for_update().filter(author=None, seconds__isnull=True):
            finish(orphan, changed_at or timezone.now(), None, "access_ended")
        return
    entry = active_entry(user, lock=True)
    if entry and (changed_at is None or entry.started_at <= changed_at):
        reason = closure_reason(user, entry)
        if reason:
            finish(entry, changed_at or timezone.now(), None, reason)
