# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from celery import shared_task

from .models import TimeEntry
from .services import reconcile


@shared_task
def close_inaccessible_timers():
    for author_id in TimeEntry.objects.filter(seconds__isnull=True).values_list("author_id", flat=True).iterator():
        reconcile(author_id)
