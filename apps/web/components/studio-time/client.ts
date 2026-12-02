/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { API_BASE_URL } from "@plane/constants";

export type Active = { id: string; issue_id: string; key: string; slug: string; started_at: string };
export type ClockData = { active: Active | null; server_time: string; confirmed: string[] };
export type Entry = {
  id: string;
  author: string | null;
  date: string;
  note: string;
  seconds: number | null;
  version: number;
  started_at: string | null;
  stopped_at: string | null;
  deleted: boolean;
};
export type Audit = {
  id: number;
  at: string;
  actor: string | null;
  action: string;
  before: Entry | null;
  after: Entry;
};
export type IssueTime = {
  key: string;
  estimate_seconds: number | null;
  total_seconds: number;
  editable: boolean;
  entries: Entry[];
  next: number | null;
};
export type History = { history: Audit[]; next: number | null };

export class TimeError extends Error {
  constructor(public status: number) {
    super(`Time tracking request failed (${status})`);
  }
}

export const clockPath = "/api/studio/time/me/";
export const issuePath = (slug: string, project: string, issue: string) =>
  `/api/studio/time/workspaces/${encodeURIComponent(slug)}/projects/${project}/issues/${issue}/`;

export async function readTime<T>(path: string): Promise<T> {
  const res = await fetch(API_BASE_URL + path, {
    credentials: "include",
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new TimeError(res.status);
  return res.json();
}

// A pending intent is shared between tabs. Only its fingerprint and UUID are persisted.
const memory = new Map<string, string>();
const prefix = (user: string) => "studio.time." + user + ".";

function pendingId(key: string) {
  try {
    return localStorage.getItem(key) || memory.get(key);
  } catch {
    return memory.get(key);
  }
}

function forget(key: string, id: string) {
  if (pendingId(key) !== id) return;
  memory.delete(key);
  try {
    localStorage.removeItem(key);
  } catch {
    /* Storage may be disabled. */
  }
}

export function pendingOperations(user: string) {
  const keys = new Set(memory.keys());
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix(user))) keys.add(key);
    }
  } catch {
    /* The in-memory intents still work. */
  }
  return [...keys]
    .filter((key) => key.startsWith(prefix(user)))
    .map((key) => ({ key, id: pendingId(key) }))
    .filter((op): op is { key: string; id: string } => !!op.id && /^[a-f0-9-]{36}$/.test(op.id));
}

export async function readClock(user: string): Promise<ClockData> {
  const pending = pendingOperations(user).slice(0, 32);
  const query = new URLSearchParams(pending.map((op) => ["operation", op.id]));
  const result = await readTime<ClockData>(clockPath + (pending.length ? "?" + query : ""));
  for (const op of pending) if (result.confirmed.includes(op.id)) forget(op.key, op.id);
  return result;
}

export async function writeTime(user: string, path: string, body: Record<string, unknown>) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([user, path, body])));
  const key = prefix(user) + Array.from(new Uint8Array(bytes), (x) => x.toString(16).padStart(2, "0")).join("");
  const reserve = () => {
    const id = pendingId(key) || crypto.randomUUID();
    memory.set(key, id);
    try {
      localStorage.setItem(key, id);
    } catch {
      /* Retain the intent in memory. */
    }
    return id;
  };
  const id = navigator.locks ? await navigator.locks.request(key, reserve) : reserve();
  const payload = JSON.stringify({ ...body, user_id: user, operation_id: id });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(API_BASE_URL + path, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: payload,
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) throw new TimeError(res.status);
      const receipt = await res.json();
      if (receipt.ok !== true) throw new Error("Missing time tracking receipt");
      forget(key, id);
      return;
    } catch (error) {
      if (error instanceof TimeError && error.status < 500 && ![408, 425, 429].includes(error.status)) {
        forget(key, id);
        throw error;
      }
      if (attempt === 1 || (error instanceof TimeError && error.status === 429)) throw error;
    }
  }
}

export function elapsed(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, "0")).join(":");
}

export function parseDuration(raw: string): number | undefined {
  const input = raw.trim().replace(",", ".");
  const hm = /^(\d+):([0-5]\d)(?::([0-5]\d))?$/.exec(input);
  const seconds = hm
    ? Number(hm[1]) * 3600 + Number(hm[2]) * 60 + Number(hm[3] || 0)
    : /^\d+(?:\.\d{1,2})?$/.test(input)
      ? Math.round(Number(input) * 3600)
      : NaN;
  if (Number.isSafeInteger(seconds) && seconds >= 0 && seconds <= 2147483647) return seconds;
}
