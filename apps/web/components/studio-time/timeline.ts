/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TIssueActivityComment } from "@plane/types";
import type { Audit, History } from "./client";

export function distinctRevisions(pages: History[]) {
  const rows = new Map<number, Audit>();
  for (const page of pages) for (const row of page.history) rows.set(row.id, row);
  return [...rows.values()];
}

// Plane timestamps can carry PostgreSQL microseconds; JavaScript Date keeps milliseconds.
function remainingMicros(timestamp?: string) {
  const digits = timestamp?.match(/\.\d{3}(\d{1,3})/)?.[1];
  return digits ? Number(digits.padEnd(3, "0")) : 0;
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
    const micros = remainingMicros(a.created_at) - remainingMicros(b.created_at);
    if (micros) return micros * direction;
    if ("revision" in a && "revision" in b) return (a.revision.id - b.revision.id) * direction;
    return (Number("revision" in a) - Number("revision" in b)) * direction;
  });
}
