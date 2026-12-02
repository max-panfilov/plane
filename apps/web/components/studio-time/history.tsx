/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef } from "react";
import useSWRInfinite from "swr/infinite";
import { ActivityTimelineItem, ActivityTimelineTimestamp } from "@plane/blocks/activity";
import { TimeTrackingOutline } from "@makeplane/propel/icons";
import { calculateTimeAgo, renderFormattedDate, renderFormattedTime } from "@plane/utils";
import { useUser } from "@/hooks/store/user";
import { useClock } from "./clock";
import { readTime, type Audit, type History } from "./client";
import { useTimeCopy } from "./copy";
import { EntrySnapshot } from "./entries";

export function useTimeHistory(path: string, enabled: boolean) {
  const user = useUser().data?.id;
  const revision = useClock().generation;
  const lastRevision = useRef(revision);
  const result = useSWRInfinite<History>(
    (_index, previous: History | null) => {
      if (!user || !enabled || (previous && previous.next === null)) return null;
      return [path, user, "activity-history", previous?.next ?? 0];
    },
    ([url, , , offset]: [string, string, string, number]) => readTime<History>(`${url}?history=1&offset=${offset}`),
    { revalidateAll: true, refreshInterval: 30000 }
  );
  const { mutate } = result;
  useEffect(() => {
    if (enabled && revision !== lastRevision.current) void mutate();
    lastRevision.current = revision;
  }, [enabled, revision, mutate]);
  return result;
}

export function TimeRevision({ row, last }: { row: Audit; last: boolean }) {
  const copy = useTimeCopy();
  return (
    <ActivityTimelineItem
      icon={<TimeTrackingOutline />}
      showConnector={!last}
      actor={row.actor ?? copy.system}
      timestamp={
        <ActivityTimelineTimestamp tooltip={`${renderFormattedDate(row.at)}, ${renderFormattedTime(row.at)}`}>
          {calculateTimeAgo(row.at)}
        </ActivityTimelineTimestamp>
      }
    >
      <strong>
        {copy.title} · {copy.actions[row.action as keyof typeof copy.actions] || row.action}
      </strong>
      {row.before && (
        <span className="block">
          {copy.before}: <EntrySnapshot entry={row.before} copy={copy} />
        </span>
      )}
      <span className="block">
        {copy.after}: <EntrySnapshot entry={row.after} copy={copy} />
      </span>
    </ActivityTimelineItem>
  );
}
