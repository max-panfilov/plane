/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import { useUser } from "@/hooks/store/user";
import { button, input, useTimeMutation } from "./clock";
import { elapsed, issuePath, parseDuration, type Entry } from "./client";
import { useTimeCopy } from "./copy";
import { useIssueTime } from "./use-issue-time";

type Copy = ReturnType<typeof useTimeCopy>;
type Submit = ReturnType<typeof useTimeMutation>["submit"];
type Props = { workspaceSlug: string; projectId: string; issueId: string };
const timeValue = (s: number | null, copy: Copy) => (s == null ? copy.active : elapsed(s));

function localDay(zone: string | undefined) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((part) => part.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function EntryForm({
  entry,
  path,
  submit,
  close,
  busy,
}: {
  entry?: Entry;
  path: string;
  submit: Submit;
  close: () => void;
  busy: boolean;
}) {
  const copy = useTimeCopy();
  const zone = useUser().data?.user_timezone;
  const [day, setDay] = useState(() => entry?.date ?? localDay(zone));
  const [duration, setDuration] = useState(entry?.seconds != null ? elapsed(entry.seconds) : "");
  const [note, setNote] = useState(entry?.note ?? "");
  const [invalid, setInvalid] = useState(false);
  return (
    <form
      className="flex flex-wrap items-end gap-3 rounded-md bg-layer-1 p-3"
      onSubmit={async (event) => {
        event.preventDefault();
        const seconds = parseDuration(duration);
        if (seconds === undefined || (!entry && seconds === 0) || !day) {
          setInvalid(true);
          return;
        }
        setInvalid(false);
        if (
          await submit(
            path,
            {
              action: entry ? "edit" : "manual",
              ...(entry ? { entry_id: entry.id, version: entry.version } : {}),
              date: day,
              seconds,
              note,
            },
            close
          )
        )
          close();
      }}
    >
      <label className="flex flex-col gap-1">
        {copy.date}
        <input required type="date" className={input} value={day} onChange={(e) => setDay(e.target.value)} />
      </label>
      <label className="flex flex-col gap-1">
        {copy.duration}
        <input
          required
          className={input}
          placeholder="1:30"
          value={duration}
          onChange={(e) => setDuration(e.target.value)}
        />
      </label>
      <label className="flex min-w-36 flex-1 flex-col gap-1">
        {copy.note}
        <input className={input} maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <button type="submit" className={button} disabled={busy}>
        {copy.save}
      </button>
      <button type="button" className={button} onClick={close}>
        {copy.cancel}
      </button>
      {invalid && <span role="alert">{copy.invalid}</span>}
    </form>
  );
}

export function EntrySnapshot({ entry, copy }: { entry: Entry; copy: Copy }) {
  return (
    <span className="break-words">
      {entry.author} · {entry.date} · {timeValue(entry.seconds, copy)}
      {entry.note && ` · ${entry.note}`}
      {entry.deleted && ` · ${copy.deleted}`}
    </span>
  );
}

export const TimeEntries = observer(function TimeEntries({ workspaceSlug, projectId, issueId }: Props) {
  const copy = useTimeCopy();
  const path = issuePath(workspaceSlug, projectId, issueId);
  const [offset, setOffset] = useState(0);
  const [form, setForm] = useState<Entry | "manual" | null>(null);
  const { busy, error, submit } = useTimeMutation();
  const { data, error: loadError, mutate } = useIssueTime(path, offset);
  if (loadError && (!data || [401, 403, 404].includes(loadError.status)))
    return (
      <p role="status">
        {copy.unavailable}{" "}
        <button type="button" className={button} onClick={() => void mutate()}>
          {copy.retry}
        </button>
      </p>
    );
  if (!data) return <p role="status">{copy.waiting}</p>;
  const following = data.next;
  return (
    <div className="flex flex-col gap-3 text-13">
      {data.editable && !form && (
        <div>
          <button
            type="button"
            className={button}
            onClick={() => {
              setOffset(0);
              setForm("manual");
            }}
          >
            {copy.add}
          </button>
        </div>
      )}
      {error && (
        <span role="alert" className="text-danger-primary">
          {error}
        </span>
      )}
      {form && data.editable && (
        <EntryForm
          key={form === "manual" ? form : form.id}
          path={path}
          entry={form === "manual" ? undefined : form}
          submit={submit}
          busy={busy}
          close={() => setForm(null)}
        />
      )}
      {data.entries.length ? (
        data.entries.map((row) => (
          <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-subtle pt-2">
            <div className="min-w-0">
              <EntrySnapshot entry={row} copy={copy} />
              <span className="ml-2 text-11 text-secondary">{row.started_at ? copy.timer : copy.manual}</span>
            </div>
            {data.editable && (
              <div className="flex gap-1">
                <button type="button" className={button} disabled={busy} onClick={() => setForm(row)}>
                  {copy.edit}
                </button>
                <button
                  type="button"
                  className={button}
                  disabled={busy}
                  onClick={async () => {
                    if (
                      window.confirm(copy.deleteConfirm) &&
                      (await submit(path, { action: "delete", entry_id: row.id, version: row.version }))
                    )
                      setForm(null);
                  }}
                >
                  {copy.remove}
                </button>
              </div>
            )}
          </div>
        ))
      ) : (
        <p className="text-secondary">{copy.none}</p>
      )}
      {(offset > 0 || following != null) && (
        <div className="flex gap-2">
          <button
            type="button"
            className={button}
            disabled={!offset}
            onClick={() => setOffset(Math.max(0, offset - 30))}
          >
            {copy.prev}
          </button>
          <button
            type="button"
            className={button}
            disabled={following == null}
            onClick={() => following != null && setOffset(following)}
          >
            {copy.next}
          </button>
        </div>
      )}
    </div>
  );
});
