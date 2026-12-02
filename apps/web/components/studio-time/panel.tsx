/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import { button, input, useClock, useTimeMutation } from "./clock";
import { clockPath, elapsed, issuePath } from "./client";
import { useTimeCopy } from "./copy";
import { EntryForm } from "./entries";
import { useIssueTime } from "./use-issue-time";

type Submit = ReturnType<typeof useTimeMutation>["submit"];
type Props = { workspaceSlug: string; projectId: string; issueId: string };
function EstimateField({
  seconds,
  editable,
  submit,
  path,
  busy,
}: {
  seconds: number | null;
  editable: boolean;
  submit: Submit;
  path: string;
  busy: boolean;
}) {
  const copy = useTimeCopy();
  const value = seconds == null ? "" : String(seconds / 3600);
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const text = draft ?? value;
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const hours = text.trim().replace(",", ".");
        if (hours && !/^\d{1,6}(?:\.\d{1,2})?$/.test(hours)) {
          setInvalid(true);
          return;
        }
        setInvalid(false);
        if (await submit(path, { action: "estimate", hours: hours || null })) setDraft(null);
      }}
    >
      <label className="flex items-center gap-2">
        {copy.estimate}
        <input
          className={input + " w-20"}
          inputMode="decimal"
          value={text}
          placeholder="—"
          readOnly={!editable}
          onChange={(e) => setDraft(e.target.value)}
        />
      </label>
      {editable && draft !== null && (
        <button className={button} disabled={busy}>
          {copy.save}
        </button>
      )}
      {invalid && <span role="alert">{copy.invalidHours}</span>}
    </form>
  );
}

export const IssueTimePanel = observer(function IssueTimePanel({ workspaceSlug, projectId, issueId }: Props) {
  const copy = useTimeCopy();
  const clock = useClock();
  const path = issuePath(workspaceSlug, projectId, issueId);
  const [adding, setAdding] = useState(false);
  const { busy, error, submit } = useTimeMutation();
  const load = useIssueTime(path);
  if ([401, 403, 404].includes(load.error?.status)) return null;
  if (!load.data) {
    if (!load.error) return null;
    return (
      <div role="alert">
        {copy.unavailable}{" "}
        <button type="button" className={button} onClick={() => void load.mutate()}>
          {copy.retry}
        </button>
      </div>
    );
  }
  const data = load.data;
  const active = clock.active;
  const running = active?.issue_id === issueId;
  async function toggleTimer() {
    if (running && active) {
      await submit(clockPath, { action: "stop", expected: active.id });
      return;
    }
    if (active && !window.confirm(copy.switchTimer(active.key, data.key))) return;
    await submit(path, { action: "start", expected: active?.id ?? null });
  }
  return (
    <section
      aria-label={copy.title}
      className="flex min-w-0 flex-col gap-3 rounded-lg border border-subtle p-3 text-13 text-primary"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{copy.title}</h3>
        <span className="tabular-nums">
          {copy.logged} <strong>{elapsed(data.total_seconds)}</strong>
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <EstimateField
          seconds={data.estimate_seconds}
          editable={data.editable}
          busy={busy}
          path={path}
          submit={submit}
        />
        {data.editable && (
          <>
            <button type="button" className={button} disabled={busy || !clock.ready} onClick={() => void toggleTimer()}>
              {running ? copy.stop : copy.start}
            </button>
            <button
              type="button"
              className={button}
              disabled={busy}
              onClick={() => {
                setAdding(true);
              }}
            >
              {copy.add}
            </button>
          </>
        )}
      </div>
      {clock.syncError && (
        <div role="status">
          {copy.unavailable}{" "}
          <button type="button" className={button} onClick={() => void clock.refresh(true)}>
            {copy.retry}
          </button>
        </div>
      )}
      {error && (
        <span role="alert" className="text-danger-primary">
          {error}
        </span>
      )}
      {adding && data.editable && <EntryForm path={path} submit={submit} busy={busy} close={() => setAdding(false)} />}
    </section>
  );
});
