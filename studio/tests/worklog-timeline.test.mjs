import test from "node:test";
import assert from "node:assert/strict";
import { collectRevisions, mergeTimeHistory } from "../../apps/web/components/studio-time/timeline.ts";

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

test("read every audit page once and deduplicate overlapping rows", async () => {
  const visited = [];
  const records = await collectRevisions(async (offset) => {
    visited.push(offset);
    return offset === 0
      ? { history: [{ id: 3 }, { id: 2 }], next: 2 }
      : { history: [{ id: 2 }, { id: 1 }], next: null };
  });
  assert.deepEqual(visited, [0, 2]);
  assert.deepEqual(
    records.map((row) => row.id),
    [3, 2, 1]
  );
});
