/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect } from "react";
import useSWR from "swr";
import { useUser } from "@/hooks/store/user";
import { useClock } from "./clock";
import { readTime, type IssueTime } from "./client";

export function useIssueTime(path: string, offset = 0) {
  const user = useUser().data?.id;
  const revision = useClock().generation;
  const result = useSWR(
    user ? [path, user, offset] : null,
    ([url, , at]) => readTime<IssueTime>(`${url}?offset=${at}`),
    { refreshInterval: 30000 }
  );
  const { mutate } = result;
  useEffect(() => {
    if (revision) void mutate();
  }, [revision, mutate]);
  return result;
}
