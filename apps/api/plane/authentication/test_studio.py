# SPDX-License-Identifier: AGPL-3.0-only
from time import time
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

from django.utils import timezone
from django.test import TestCase, override_settings

from plane.db.models import User
from plane.license.models import Instance, InstanceAdmin

from . import studio


@override_settings(WEB_URL="https://testserver", SESSION_COOKIE_SECURE=True, ALLOWED_HOSTS=["testserver"])
class LoginTests(TestCase):
    def setUp(self):
        self.user = User.objects.create(username="studio", email="member@example.invalid")
        self.sub = str(uuid4())
        self.cfg = dict(mode="only", issuer="https://test.invalid/realm", secret="x"*40,
                        accounts={self.sub: str(self.user.pk)})
        self.config = patch.object(studio, "configuration", return_value=self.cfg)
        self.config.start()
        self.addCleanup(self.config.stop)

    def start(self, prefix=studio.PREFIX):
        r = self.client.get(prefix + "start/", secure=True)
        self.assertEqual(r.status_code, 302)
        params = parse_qs(urlsplit(r.url).query)
        self.assertEqual(params["code_challenge_method"], ["S256"])
        self.assertEqual(params["redirect_uri"], ["https://testserver" + prefix + "callback/"])
        self.assertNotIn("client_secret", params)
        return dict(state=params["state"][0], code="one-time-code")

    def finish(self, params, prefix=studio.PREFIX, subject=None):
        with patch.object(studio, "identity", return_value=subject or self.sub), \
             patch.object(studio, "exchange", return_value=dict(access_token="fixture", expires_in=840)), \
             patch.object(studio, "active", return_value=True):
            return self.client.get(prefix + "callback/", params, secure=True)

    def test_callback_and_revocation(self):
        params = self.start()
        self.assertEqual(self.finish(params).status_code, 302)
        self.assertEqual(self.client.session["_auth_user_id"], str(self.user.pk))
        self.assertEqual(self.finish(params).status_code, 403)
        self.assertNotIn("fixture", str(dict(self.client.session)))
        self.cfg["accounts"].clear()
        self.assertEqual(self.client.get("/api/users/me/").status_code, 403)
        self.assertNotIn("_auth_user_id", self.client.session)

    def test_no_implicit_linking(self):
        self.assertEqual(self.finish(self.start(), subject=str(uuid4())).status_code, 403)
        self.assertEqual(self.finish(dict(self.start(), state="wrong")).status_code, 403)
        self.assertEqual(self.finish(self.start(studio.ADMIN), studio.ADMIN).status_code, 403)
        self.user.is_active = False
        self.user.save()
        self.assertEqual(self.finish(self.start()).status_code, 403)
        self.assertFalse(self.client.session.get("_auth_user_id"))

    def test_admin_isolation(self):
        InstanceAdmin.objects.create(instance=Instance.objects.create(last_checked_at=timezone.now()), user=self.user)
        self.assertEqual(self.finish(self.start(studio.ADMIN), studio.ADMIN).status_code, 302)
        self.assertIn("admin-session-id", self.client.cookies)
        self.assertNotIn("_auth_user_id", self.client.session)

    def test_old_password_session_and_other_flows_blocked(self):
        self.client.force_login(self.user)
        self.assertEqual(self.client.get("/api/users/me/").status_code, 403)
        for path in ["sign-up", "magic-sign-in", "spaces/sign-in", "github", "sign-in", "reset-password/u/t"]:
            self.assertEqual(self.client.post("/auth/" + path + "/").status_code, 403)
        for action in ("sign-in", "sign-up"):
            self.assertEqual(self.client.post("/api/instances/admins/" + action + "/").status_code, 403)
        self.assertEqual(self.client.get("/auth/get-csrf-token/").status_code, 200)

    def test_pilot_allows_legacy_session(self):
        self.cfg["mode"] = "pilot"
        self.client.force_login(self.user)
        self.assertEqual(self.client.get("/api/users/me/").status_code, 200)
        self.assertEqual(self.client.get("/auth/studio/mode/").json(), {"mode": "pilot"})

    def test_server_side_logout(self):
        self.assertEqual(self.finish(self.start()).status_code, 302)
        session = self.client.session
        session[studio.SESSION]["checked"] = time() - 60
        session.save()
        with patch.object(studio, "active", return_value=False):
            self.assertEqual(self.client.get("/api/users/me/").status_code, 403)
        self.assertNotIn("_auth_user_id", self.client.session)


class BridgeTests(TestCase):
    def setUp(self):
        from plane.db.models import Project, ProjectMember, State, Workspace, WorkspaceMember
        user = User.objects.create(username="owner", email="pilot@example.invalid")
        workspace = Workspace.objects.create(name="Example", slug="sample", owner=user)
        project = Project.objects.create(name="Example", identifier="WEB", workspace=workspace)
        WorkspaceMember.objects.create(member=user, workspace=workspace, role=15)
        self.member = ProjectMember.objects.create(member=user, workspace=workspace, project=project, role=15)
        State.objects.create(name="New", workspace=workspace, project=project, group="backlog", default=True)
        self.next = State.objects.create(name="Active", workspace=workspace, project=project, group="started")
        self.sub = str(uuid4())
        self.cfg = {"accounts": {self.sub: str(user.pk)}, "mode": "only", "workbench": {
            "subject": self.sub, "project": str(project.pk), "workspace": workspace.slug,
            "secret": "k"*44, "write": True,
        }}
        self.config = patch.object(studio, "configuration", return_value=self.cfg)
        self.config.start()
        self.addCleanup(self.config.stop)

    def call(self, action, **data):
        return self.client.post("/api/studio/workbench/", {"subject": self.sub, "action": action, **data},
                                content_type="application/json", HTTP_AUTHORIZATION="Bearer " + "k"*44)

    def test_assignment_replay_and_revocation(self):
        from plane.db.models import IssueAssignee, IssueComment
        op = str(uuid4())
        form = dict(operation=op, title="Fix", description="One line")
        issue = self.call("create", **form).json()
        self.assertEqual(self.call("create", **form).json(), issue)
        self.assertEqual(self.call("list").json()["items"], [issue])
        self.assertEqual(self.call("list", subject=str(uuid4())).status_code, 403)
        self.assertIn("One line", self.call("read", id=issue["id"]).json()["description"])
        update = dict(id=issue["id"], revision=issue["revision"], operation=str(uuid4()))
        for _ in range(2):
            self.assertEqual(self.call("comment", comment="Ready", **update).status_code, 200)
        self.assertEqual(IssueComment.objects.count(), 1)
        self.assertEqual(self.call("state", target=str(self.next.pk), **update).json()["state"], "Active")
        self.assertEqual(self.call("state", target=str(self.next.pk), **update).status_code, 403)
        IssueAssignee.objects.filter(issue_id=issue["id"]).update(deleted_at=timezone.now())
        self.assertEqual(self.call("list").json()["items"], [])
        self.assertEqual(self.call("read", id=issue["id"]).status_code, 403)
        self.member.is_active = False
        self.member.save()
        self.assertEqual(self.call("list").status_code, 403)
