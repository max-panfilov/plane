/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TIssueActivityComment } from "@plane/types";
import type { Audit, History } from "./client";

export async function collectRevisions(readPage: (offset: number) => Promise<History>) {
  const rows = new Map<number, Audit>();
  let offset = 0;
  while (true) {
    const page = await readPage(offset);
    for (const row of page.history) rows.set(row.id, row);
    if (page.next == null) return [...rows.values()];
    if (page.next <= offset) throw new Error("Invalid worklog history cursor");
    offset = page.next;
  }
}

export function mergeTimeHistory(native: TIssueActivityComment[], revisions: Audit[], order: "asc" | "desc") {
  const audits = revisions.map((revision) => ({
    id: "time-" + revision.id,
    activity_type: "TIME_REVISION" as const,
    created_at: revision.at,
    revision,
  }));
  const items = [...native, ...audits];
  const direction = order === "asc" ? 1 : -1;
  return items.sort((a, b) => {
    const difference = new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime();
    if (difference) return difference * direction;
    if ("revision" in a && "revision" in b) return (a.revision.id - b.revision.id) * direction;
    return 0;
  });
}
