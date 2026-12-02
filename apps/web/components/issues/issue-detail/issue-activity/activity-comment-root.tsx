/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import type { TActivityFilters } from "@plane/constants";
import {
  E_SORT_ORDER,
  BASE_ACTIVITY_FILTER_TYPES,
  EActivityFilterType,
  filterActivityOnSelectedFilters,
} from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import type { TCommentsOperations } from "@plane/types";
// components
import { CommentCard } from "@/components/comments/card/root";
// hooks
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
// local imports
import { IssueActivityItem } from "./activity/activity-list";
import { issuePath } from "@/components/studio-time/client";
import { button } from "@/components/studio-time/clock";
import { useTimeCopy } from "@/components/studio-time/copy";
import { TimeRevision, useTimeHistory } from "@/components/studio-time/history";
import { distinctRevisions, mergeTimeHistory } from "@/components/studio-time/timeline";
import { IssueActivityLoader } from "./loader";

type TIssueActivityCommentRoot = {
  workspaceSlug: string;
  projectId: string;
  isIntakeIssue: boolean;
  issueId: string;
  selectedFilters: TActivityFilters[];
  activityOperations: TCommentsOperations;
  showAccessSpecifier?: boolean;
  disabled?: boolean;
  sortOrder: E_SORT_ORDER;
};

export const IssueActivityCommentRoot = observer(function IssueActivityCommentRoot(props: TIssueActivityCommentRoot) {
  const {
    workspaceSlug,
    isIntakeIssue,
    issueId,
    selectedFilters,
    activityOperations,
    showAccessSpecifier,
    projectId,
    disabled,
    sortOrder,
  } = props;
  // translation
  const { t } = useTranslation();
  // store hooks
  const {
    activity: { getActivityAndCommentsByIssueId },
    comment: { getCommentById },
  } = useIssueDetail();
  // derived values
  const activityAndComments = getActivityAndCommentsByIssueId(issueId, sortOrder);

  const includeTime = !isIntakeIssue && selectedFilters.includes(EActivityFilterType.ACTIVITY);
  const history = useTimeHistory(issuePath(workspaceSlug, projectId, issueId), includeTime);
  const copy = useTimeCopy();
  if (!activityAndComments) return <IssueActivityLoader />;

  const filteredActivityAndComments = filterActivityOnSelectedFilters(activityAndComments, selectedFilters);

  const denied = [401, 403, 404].includes(history.error?.status);
  const pages = includeTime && !denied ? (history.data ?? []) : [];
  const rows = mergeTimeHistory(filteredActivityAndComments, distinctRevisions(pages), sortOrder);
  const earlier =
    pages.length && pages[pages.length - 1].next !== null ? (
      <button
        type="button"
        className={button}
        disabled={history.isValidating}
        onClick={() => void history.setSize((size) => size + 1)}
      >
        {copy.earlier}
      </button>
    ) : null;
  const retry =
    includeTime && history.error && !denied ? (
      <div role="status">
        {copy.unavailable}{" "}
        <button type="button" className={button} onClick={() => void history.mutate()}>
          {copy.retry}
        </button>
      </div>
    ) : null;
  if (!rows.length) {
    if (retry) return retry;
    if (includeTime && history.isLoading) return <IssueActivityLoader />;
    const isCommentsOnly = selectedFilters.every((filter) => filter === EActivityFilterType.COMMENT);
    return (
      <div className="py-6">
        <EmptyStateCompact
          assetKey={isCommentsOnly ? "comment" : "activity"}
          title={t(isCommentsOnly ? "activity_empty_state.no_comments" : "activity_empty_state.no_activity")}
        />
      </div>
    );
  }

  // the last entry ends the timeline rail
  const getEnds = (index: number) => (index === rows.length - 1 ? "bottom" : index === 0 ? "top" : undefined);

  return (
    <div>
      {retry}
      {sortOrder === E_SORT_ORDER.ASC && earlier}
      {rows.map((activityComment, index) => {
        if (activityComment.activity_type === "TIME_REVISION") {
          return (
            <TimeRevision key={activityComment.id} row={activityComment.revision} last={index === rows.length - 1} />
          );
        }
        const comment = getCommentById(activityComment.id);
        return activityComment.activity_type === "COMMENT" ? (
          <CommentCard
            key={activityComment.id}
            workspaceSlug={workspaceSlug}
            entityId={issueId}
            comment={comment}
            activityOperations={activityOperations}
            ends={getEnds(index)}
            showAccessSpecifier={!!showAccessSpecifier}
            showCopyLinkOption={!isIntakeIssue}
            disabled={disabled}
            projectId={projectId}
            enableReplies
          />
        ) : BASE_ACTIVITY_FILTER_TYPES.includes(activityComment.activity_type as EActivityFilterType) ? (
          <IssueActivityItem key={activityComment.id} activityId={activityComment.id} ends={getEnds(index)} />
        ) : null;
      })}
      {sortOrder === E_SORT_ORDER.DESC && earlier}
    </div>
  );
});
