import test from "node:test";
import assert from "node:assert/strict";
import { distinctRevisions, mergeTimeHistory } from "../../apps/web/components/studio-time/timeline.ts";

const native = [
  { id: "n1", activity_type: "ACTIVITY", created_at: "2026-12-02T09:00:00Z" },
  { id: "n2", activity_type: "COMMENT", created_at: "2026-12-02T11:00:00Z" },
];

test("merge native events and worklog revisions in either chronological order", () => {
  const history = [2, 1].map((id) => ({ id, at: "2026-12-02T10:00:00Z" }));
  const ascending = ["n1", "time-1", "time-2", "n2"];
  assert.deepEqual(
    mergeTimeHistory(native, history, "asc").map((row) => row.id),
    ascending
  );
  assert.deepEqual(
    mergeTimeHistory(native, history, "desc").map((row) => row.id),
    ascending.toReversed()
  );
  assert.equal(native.length, 2);
});

test("overlapping history pages contribute each event once", () => {
  const pages = [
    { history: [{ id: 3 }, { id: 2 }], next: 2 },
    { history: [{ id: 2 }, { id: 1 }], next: null },
  ];
  assert.deepEqual(
    distinctRevisions(pages).map((row) => row.id),
    [3, 2, 1]
  );
});

test("preserve database timestamp precision and reverse exact ties consistently", () => {
  const events = [{ ...native[0], created_at: "2026-12-02T09:00:00.001550Z" }];
  const audits = [
    { id: 5, at: "2026-12-02T09:00:00.001420Z" },
    { id: 4, at: events[0].created_at },
    { id: 3, at: "2026-12-02T09:00:00.001559Z" },
  ];
  const ids = ["time-5", "n1", "time-4", "time-3"];
  assert.deepEqual(
    mergeTimeHistory(events, audits, "asc").map((row) => row.id),
    ids
  );
  assert.deepEqual(
    mergeTimeHistory(events, audits, "desc").map((row) => row.id),
    ids.toReversed()
  );
});
