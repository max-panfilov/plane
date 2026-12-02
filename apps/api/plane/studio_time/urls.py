# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from .views import ClockView, IssueTimeView

urlpatterns = [
    path("me/", ClockView.as_view(), name="studio-active-time"),
    path(
        "workspaces/<slug:slug>/projects/<uuid:project_id>/issues/<uuid:pk>/",
        IssueTimeView.as_view(),
        name="studio-issue-time",
    ),
]
