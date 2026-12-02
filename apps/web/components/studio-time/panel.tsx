/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useState } from "react";
import useSWR from "swr";
import { observer } from "mobx-react";
import { useUser } from "@/hooks/store/user";
import { button, input, useClock, useTimeMutation } from "./clock";
import {
  clockPath,
  elapsed,
  issuePath,
  parseDuration,
  readTime,
  type Entry,
  type History,
  type IssueTime,
} from "./client";
import { useTimeCopy } from "./copy";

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

function EntryForm({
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

function EntrySnapshot({ entry, copy }: { entry: Entry; copy: Copy }) {
  return (
    <span className="break-words">
      {entry.author} · {entry.date} · {timeValue(entry.seconds, copy)}
      {entry.note && ` · ${entry.note}`}
      {entry.deleted && ` · ${copy.deleted}`}
    </span>
  );
}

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
  const user = useUser().data?.id;
  const path = issuePath(workspaceSlug, projectId, issueId);
  const [tab, setTab] = useState<"entries" | "history" | null>(null);
  const [offset, setOffset] = useState(0);
  const [form, setForm] = useState<Entry | "manual" | null>(null);
  const { busy, error, submit } = useTimeMutation();
  const load = useSWR(
    user ? [path, user, tab === "entries" ? offset : 0] : null,
    ([url, , at]) => readTime<IssueTime>(`${url}?offset=${at}`),
    { refreshInterval: 30000 }
  );
  const history = useSWR(tab === "history" && user ? [path, user, "history", offset] : null, ([url, , , at]) =>
    readTime<History>(`${url}?history=1&offset=${at}`)
  );
  const revision = clock.generation;
  const { mutate: reload } = load;
  const { mutate: reloadHistory } = history;
  useEffect(() => {
    if (revision) {
      void reload();
      if (tab === "history") void reloadHistory();
    }
  }, [revision, tab, reload, reloadHistory]);
  if ([401, 403, 404].includes(load.error?.status)) return null;
  if (!load.data) {
    if (!load.error) return null;
    return (
      <div role="alert">
        {copy.unavailable}{" "}
        <button type="button" className={button} onClick={() => void reload()}>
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
  function changeTab(next: typeof tab) {
    setTab(next);
    setOffset(0);
    setForm(null);
  }
  const following = tab === "history" ? history.data?.next : data.next;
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
                changeTab("entries");
                setForm("manual");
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
      <div className="flex gap-2">
        {(["entries", "history"] as const).map((item) => (
          <button
            key={item}
            type="button"
            className={button}
            aria-pressed={tab === item}
            onClick={() => changeTab(tab === item ? null : item)}
          >
            {copy[item]}
          </button>
        ))}
      </div>
      {tab === "entries" &&
        (data.entries.length ? (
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
        ))}
      {tab === "history" &&
        (!history.data ? (
          <p>{history.error ? copy.unavailable : copy.waiting}</p>
        ) : history.data.history.length ? (
          history.data.history.map((row) => (
            <div key={row.id} className="border-t border-subtle pt-2">
              <strong>{copy.actions[row.action as keyof typeof copy.actions] || row.action}</strong> ·{" "}
              {row.actor ?? copy.system} · {new Date(row.at).toLocaleString()}
              {row.before && (
                <p>
                  {copy.before}: <EntrySnapshot entry={row.before} copy={copy} />
                </p>
              )}
              <p>
                {copy.after}: <EntrySnapshot entry={row.after} copy={copy} />
              </p>
            </div>
          ))
        ) : (
          <p className="text-secondary">{copy.noHistory}</p>
        ))}
      {tab && (offset > 0 || following != null) && (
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
    </section>
  );
});
