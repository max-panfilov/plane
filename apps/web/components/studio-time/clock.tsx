/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useContext, useEffect, useRef, useState } from "react";
import { observer } from "mobx-react";
import { Link, useParams } from "react-router";
import { StoreContext } from "@/lib/store-context";
import { useUser } from "@/hooks/store/user";
import { clockPath, elapsed, TimeError, writeTime } from "./client";
import { useTimeCopy } from "./copy";

export const button =
  "rounded-md border border-subtle bg-surface-1 px-2 py-1 text-12 font-medium text-secondary hover:bg-layer-1 disabled:opacity-50";
export const input = "min-w-0 rounded-md border border-subtle bg-canvas px-2 py-1 text-13 text-primary";
export const useClock = () => useContext(StoreContext).studioClock;

export function useTimeMutation() {
  const clock = useClock();
  const copy = useTimeCopy();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  async function submit(path: string, body: Record<string, unknown>, onConflict?: () => void) {
    if (!clock.user || lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await writeTime(clock.user, path, body);
      await clock.changed();
      return true;
    } catch (e) {
      setError(e instanceof TimeError && e.status === 409 ? copy.conflict : copy.failed);
      if (e instanceof TimeError && e.status === 409) onConflict?.();
      clock.update();
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { busy, error, submit };
}

export const RunningClock = observer(function RunningClock() {
  const clock = useClock();
  const active = clock.active;
  const copy = useTimeCopy();
  const { busy, error, submit } = useTimeMutation();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active?.id]);
  if (!active) return null;
  return (
    <div
      aria-label={copy.title}
      className="flex min-w-0 shrink-0 items-center gap-1 rounded-md bg-layer-1 px-1 text-12"
    >
      <Link
        to={`/${active.slug}/browse/${active.key}/`}
        className="max-w-24 truncate font-medium text-primary"
        title={active.key}
      >
        {active.key}
      </Link>
      <span className="tabular-nums">{elapsed((now + clock.offset - Date.parse(active.started_at)) / 1000)}</span>
      <button
        type="button"
        className={button}
        disabled={busy || !clock.ready}
        onClick={() => void submit(clockPath, { action: "stop", expected: active.id })}
      >
        {copy.stop}
      </button>
      {clock.syncError && (
        <button type="button" className={button} title={copy.unavailable} onClick={() => void clock.refresh(true)}>
          {copy.retry}
        </button>
      )}
      {error && (
        <span role="alert" className="max-w-40 text-11 text-danger-primary">
          {error}
        </span>
      )}
    </div>
  );
});

export const ClockSession = observer(function ClockSession() {
  const clock = useClock();
  const user = useUser().data?.id;
  const params = useParams();
  useEffect(() => {
    if (!user) return;
    clock.connect(user);
    const refresh = () => {
      if (!document.hidden) void clock.refresh();
    };
    const timer = setInterval(refresh, 15000);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
      clock.disconnect();
    };
  }, [user, clock]);
  if (!user || params.workspaceSlug || !clock.active) return null;
  return (
    <div className="fixed top-1 right-2 z-50">
      <RunningClock />
    </div>
  );
});
