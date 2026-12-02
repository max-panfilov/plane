# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from uuid import uuid4

from django.db import close_old_connections
from django.test import TransactionTestCase
from django.utils import timezone
from rest_framework.test import APIClient

from plane.db.models import Issue, Project, ProjectMember, User, Workspace, WorkspaceMember

from .models import Revision, TimeEntry
from .tasks import close_inaccessible_timers


class TimeTrackingTests(TransactionTestCase):
    def setUp(self):
        self.owner = User.objects.create(username="timer-owner", email="owner@example.invalid")
        self.editor = User.objects.create(username="timer-editor", email="editor@example.invalid")
        self.workspace = Workspace.objects.create(name="Studio", slug="studio", owner=self.owner)
        self.project = Project.objects.create(name="Time", identifier="TIME", workspace=self.workspace)
        for user in (self.owner, self.editor):
            WorkspaceMember.objects.create(member=user, workspace=self.workspace, role=15)
            ProjectMember.objects.create(member=user, workspace=self.workspace, project=self.project, role=15)
        self.a, self.b = [
            Issue.objects.create(name=key, project=self.project, workspace=self.workspace) for key in ("A", "B")
        ]
        self.client = self.as_user(self.owner)

    @staticmethod
    def as_user(user):
        client = APIClient()
        client.force_authenticate(user=user)
        return client

    def path(self, issue):
        return f"/api/studio/time/workspaces/studio/projects/{self.project.pk}/issues/{issue.pk}/"

    def post(self, issue, action, client=None, **data):
        path = self.path(issue) if issue else "/api/studio/time/me/"
        return (client or self.client).post(
            path, {"operation_id": str(uuid4()), "action": action, **data}, format="json"
        )

    def test_fractional_estimate_and_manual_audit(self):
        for hours, seconds in (("0.2", 720), ("0,5", 1800), ("0.70", 2520), (None, None)):
            self.assertEqual(self.post(self.a, "estimate", hours=hours).status_code, 200)
            self.assertEqual(self.client.get(self.path(self.a)).data["estimate_seconds"], seconds)
        self.assertEqual(self.post(self.a, "estimate", hours="0.001").status_code, 400)
        key = str(uuid4())
        values = {"date": "2026-12-01", "seconds": 2700, "note": "draft", "operation_id": key}
        saved = self.post(self.a, "manual", **values)
        self.assertEqual(saved.status_code, 200)
        self.assertEqual(self.post(self.a, "manual", **values).data, saved.data)
        receipts = "/api/studio/time/me/?operation=" + key
        self.assertEqual([str(item) for item in self.client.get(receipts).data["confirmed"]], [key])
        self.assertEqual(self.as_user(self.editor).get(receipts).data["confirmed"], [])
        row = TimeEntry.objects.get()
        self.assertEqual(self.post(self.a, "manual", **{**values, "seconds": 1}).status_code, 409)
        other = self.as_user(self.editor)
        update = dict(date="2026-12-02", seconds=1800, note="corrected", entry_id=str(row.pk), version=1)
        self.assertEqual(self.post(self.a, "edit", client=other, **update).status_code, 200)
        self.assertEqual(self.post(self.a, "edit", client=other, **update).status_code, 409)
        self.assertEqual(self.client.get(self.path(self.a)).data["total_seconds"], 1800)
        self.assertEqual(self.post(self.b, "delete", client=other, version=2, entry_id=str(row.pk)).status_code, 404)
        self.assertEqual(self.post(self.a, "delete", client=other, version=2, entry_id=str(row.pk)).status_code, 200)
        self.assertEqual(self.client.get(self.path(self.a)).data["total_seconds"], 0)
        events = self.client.get(self.path(self.a) + "?history=1").data["history"]
        self.assertEqual([e["action"] for e in events], ["delete", "edit", "manual"])
        edits = Revision.objects.get(action="edit")
        self.assertEqual(
            (edits.actor_id, edits.before["seconds"], edits.after["seconds"]), (self.editor.id, 2700, 1800)
        )
        row.refresh_from_db()
        self.assertEqual(row.author_id, self.owner.id)

    def test_atomic_switch_and_stale_stop(self):
        self.assertEqual(self.post(self.a, "start", expected=None).status_code, 200)
        first = TimeEntry.objects.get()
        TimeEntry.objects.filter(pk=first.pk).update(started_at=timezone.now() - timedelta(seconds=42))
        self.assertEqual(self.post(self.b, "start", expected=None).status_code, 409)
        switch = {"expected": str(first.pk), "operation_id": str(uuid4())}
        self.assertEqual(self.post(self.b, "start", **switch).status_code, 200)
        self.assertEqual(self.post(self.b, "start", **switch).status_code, 200)
        second = TimeEntry.objects.get(seconds=None)
        first.refresh_from_db()
        self.assertEqual(first.stopped_at, second.started_at)
        self.assertGreaterEqual(first.seconds, 42)
        self.assertEqual(self.post(None, "stop", expected=str(first.pk)).status_code, 409)
        self.assertEqual(self.as_user(self.editor).get("/api/studio/time/me/").data["active"], None)
        stop = {"expected": str(second.pk), "operation_id": str(uuid4())}
        self.assertEqual(self.post(None, "stop", **stop).status_code, 200)
        self.assertEqual(self.post(None, "stop", **stop).status_code, 200)
        self.assertEqual(Revision.objects.filter(action="stop").count(), 1)

    def test_concurrent_starts(self):
        barrier = Barrier(2)

        def start(issue):
            close_old_connections()
            try:
                barrier.wait(timeout=10)
                return self.post(issue, "start", client=self.as_user(self.owner), expected=None).status_code
            finally:
                close_old_connections()

        with ThreadPoolExecutor(max_workers=2) as pool:
            codes = list(pool.map(start, [self.a, self.b]))
        self.assertEqual(sorted(codes), [200, 409])
        self.assertEqual(TimeEntry.objects.filter(seconds=None).count(), 1)

    def test_membership_revocation_closes_timer_and_hides_history(self):
        self.assertEqual(self.post(self.a, "start").status_code, 200)
        ProjectMember.objects.filter(member=self.owner).update(is_active=False)
        self.assertEqual(self.client.get(self.path(self.a)).status_code, 404)
        self.assertIsNone(self.client.get("/api/studio/time/me/").data["active"])
        close_inaccessible_timers()
        self.assertFalse(TimeEntry.objects.filter(seconds=None).exists())
        self.assertEqual(Revision.objects.filter(action="access_ended").count(), 1)

    def test_guest_visibility_and_cross_project_binding(self):
        ProjectMember.objects.filter(member=self.editor).update(role=5)
        guest = self.as_user(self.editor)
        self.assertEqual(guest.get(self.path(self.a)).status_code, 404)
        self.project.guest_view_all_features = True
        self.project.save(update_fields=["guest_view_all_features"])
        self.assertFalse(guest.get(self.path(self.a)).data["editable"])
        self.assertEqual(self.post(self.a, "start", client=guest).status_code, 403)
        Issue.objects.filter(pk=self.a.pk).update(created_by=self.editor)
        self.assertEqual(self.post(self.a, "start", client=guest).status_code, 200)
        self.assertEqual(guest.get(self.path(self.a).replace(str(self.project.pk), str(uuid4()))).status_code, 404)

    def test_archive_closes_session_at_transition(self):
        self.assertEqual(self.post(self.a, "start").status_code, 200)
        self.a.archived_at = timezone.localdate()
        self.a.save(update_fields=["archived_at"])
        self.assertFalse(TimeEntry.objects.filter(seconds=None).exists())
        self.assertEqual(Revision.objects.get(action="archived").actor_id, None)
        self.assertFalse(self.client.get(self.path(self.a)).data["editable"])
        self.assertEqual(self.post(self.a, "start").status_code, 403)

    def test_workspace_admin_reuses_project_membership_rule(self):
        WorkspaceMember.objects.filter(member=self.editor).update(role=20)
        ProjectMember.objects.filter(member=self.editor).update(role=5)
        self.project.guest_view_all_features = True
        self.project.save(update_fields=["guest_view_all_features"])
        editor = self.as_user(self.editor)
        self.assertEqual(self.post(self.a, "estimate", client=editor, hours="0.5").status_code, 200)
        ProjectMember.objects.filter(member=self.editor).update(is_active=False)
        self.assertEqual(self.post(self.a, "estimate", client=editor, hours="1").status_code, 404)
