# SPDX-License-Identifier: AGPL-3.0-only
"""Narrow Workbench service contract, scoped to one pre-linked member and one project."""
from html import escape
from uuid import UUID
import json
import secrets

from django.db import transaction
from django.http import JsonResponse

from plane.app.permissions import ROLE
from plane.db.models import Issue, IssueAssignee, IssueComment, Project, ProjectMember, State, User, WorkspaceMember

ROLES = (ROLE.MEMBER.value, ROLE.ADMIN.value)
SOURCE = "studio-workbench"


def check(ok):
    if not ok:
        raise ValueError("Rejected")


def text(value, limit):
    check(isinstance(value, str) and 0 < len(value.strip()) <= limit and "\x00" not in value)
    return value.strip()


def summary(issue, detail=False):
    data = dict(id=str(issue.pk), key=f"{issue.project.identifier}-{issue.sequence_id}",
                title=issue.name, state=issue.state.name, priority=issue.priority,
                due=issue.target_date, revision=issue.updated_at.isoformat())
    if detail:
        data["description"] = (issue.description_stripped or "")[:6000]
        data["states"] = list(State.objects.filter(project=issue.project, group__in=("started", "unstarted"))
                              .values("id", "name")[:30])
    return data


@transaction.atomic
def execute(cfg, data):
    binding = cfg["workbench"]
    check(binding["subject"] == data["subject"])
    uid = cfg["accounts"][data["subject"]]
    user = User.objects.get(id=uid, is_active=True, is_bot=False)
    project = Project.objects.select_related("workspace").get(
        id=binding["project"], workspace__slug=binding["workspace"],
        workspace__deleted_at=None, archived_at=None,
    )
    fields = dict(member=user, workspace=project.workspace, is_active=True, role__in=ROLES)
    WorkspaceMember.objects.get(**fields)
    ProjectMember.objects.select_for_update().get(project=project, **fields)
    items = Issue.objects.filter(project=project, workspace=project.workspace, archived_at=None,
                                 is_draft=False, issue_assignee__assignee=user,
                                 issue_assignee__deleted_at=None, state__project=project,
                                 state__deleted_at=None).select_related("state", "project")
    action = data["action"]
    if action == "list":
        current = items.filter(state__group__in=("backlog", "unstarted", "started"))
        offset = data.get("offset", 0)
        check(type(offset) is int and 0 <= offset <= 100000)
        page = list(current.order_by("-updated_at", "id")[offset:offset+41])
        return dict(items=[summary(row) for row in page[:40]], more=len(page) > 40)
    if action == "read":
        return summary(items.get(id=UUID(data["id"])), True)
    check(binding.get("write") is True)
    op = str(UUID(data["operation"]))
    audit = dict(created_by=user, updated_by=user, project=project, workspace=project.workspace)
    if action == "create":
        title = text(data["title"], 160)
        body = "<p>" + escape(text(data["description"], 1500)).replace("\n", "<br>") + "</p>"
        prior = Issue.objects.filter(project=project, external_source=SOURCE, external_id=op).first()
        if prior:
            check(prior.created_by_id == user.pk and prior.name == title and prior.description_html == body)
            return summary(items.get(pk=prior.pk))
        state = State.objects.get(project=project, default=True, group__in=("backlog", "unstarted", "started"))
        row = Issue(name=title, description_html=body, state=state, external_source=SOURCE,
                                   external_id=op, **audit)
        row.save(disable_auto_set_user=True)
        IssueAssignee(issue=row, assignee=user, **audit).save(disable_auto_set_user=True)
        return summary(items.get(pk=row.pk))
    row = items.select_for_update(of=("self",)).get(id=UUID(data["id"]))
    check(row.updated_at.isoformat() == data["revision"])
    if action == "state":
        state = State.objects.get(project=project, pk=UUID(data["target"]), group__in=("started", "unstarted"))
        if row.state_id != state.pk:
            check(row.state.group in ("backlog", "started", "unstarted"))
            row.state = state
            row.updated_by = user
            row.save(disable_auto_set_user=True)
    elif action == "comment":
        html = "<p>" + escape(text(data["comment"], 1500)).replace("\n", "<br>") + "</p>"
        item = IssueComment.objects.filter(issue=row, external_source=SOURCE, external_id=op).first()
        if item is None:
            item = IssueComment(issue=row, external_source=SOURCE, external_id=op, actor=user,
                                comment_html=html, access="INTERNAL", **audit)
            item.save(disable_auto_set_user=True)
        check(item.actor_id == user.pk and item.comment_html == html)
    else:
        raise ValueError("Unknown action")
    return summary(row)


def handle(request, cfg):
    from django.core.exceptions import ObjectDoesNotExist, ValidationError
    try:
        key = cfg["workbench"]["secret"]
        check(len(key) >= 40 and request.method == "POST" and not request.COOKIES and not request.headers.get("Origin"))
        check(secrets.compare_digest("Bearer " + key, request.headers.get("Authorization", "")))
        check(request.content_type == "application/json" and len(request.body) <= 8192)
        result = execute(cfg, json.loads(request.body))
        return JsonResponse(result, headers={"Cache-Control": "no-store"})
    except (ObjectDoesNotExist, KeyError, TypeError, ValueError, AttributeError, ValidationError):
        return JsonResponse({"error": "unavailable"}, status=403)
