import assert from "node:assert/strict";
import test from "node:test";

import {
  createDraft,
  clearOwnerDrafts,
  draftKey,
  hasUnsavedDrafts,
  loadDrafts,
  saveDrafts,
  updateDraft,
  type DraftStorage,
} from "../lib/drafts.ts";

class MemoryStorage implements DraftStorage {
  private values = new Map<string, string>();

  getItem(key: string) {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string) {
    this.values.set(key, value);
  }

  removeItem(key: string) {
    this.values.delete(key);
  }

  get length() {
    return this.values.size;
  }

  key(index: number) {
    return [...this.values.keys()][index] ?? null;
  }
}

test("drafts survive reload only inside their owner and session namespace", () => {
  const storage = new MemoryStorage();
  const draft = createDraft(
    "owner-a",
    "session-a",
    "log-set",
    { exerciseId: "squat", reps: 5 },
    "mutation-1",
  );

  saveDrafts(storage, "owner-a", "session-a", [draft]);

  assert.deepEqual(loadDrafts(storage, "owner-a", "session-a"), [draft]);
  assert.deepEqual(loadDrafts(storage, "owner-b", "session-a"), []);
  assert.deepEqual(loadDrafts(storage, "owner-a", "session-b"), []);
  assert.notEqual(
    draftKey("owner-a", "session-a"),
    draftKey("owner-b", "session-a"),
  );
});

test("a failed draft retries with its original mutation id and blocks completion", () => {
  const original = createDraft(
    "owner-a",
    "session-a",
    "log-interval",
    { seconds: 60 },
    "stable-mutation-id",
  );
  const failed = updateDraft(original, "error", "Network unavailable");
  const retried = updateDraft(failed, "pending");

  assert.equal(retried.mutationId, "stable-mutation-id");
  assert.equal(retried.error, undefined);
  assert.equal(hasUnsavedDrafts([retried]), true);
  assert.equal(hasUnsavedDrafts([updateDraft(retried, "saved")]), false);
});

test("corrupt or cross-scoped stored drafts are discarded", () => {
  const storage = new MemoryStorage();
  storage.setItem(draftKey("owner-a", "session-a"), "not-json");
  assert.deepEqual(loadDrafts(storage, "owner-a", "session-a"), []);

  storage.setItem(
    draftKey("owner-a", "session-a"),
    JSON.stringify([
      createDraft(
        "owner-b",
        "session-a",
        "log-set",
        { reps: 3 },
        "mutation-2",
      ),
    ]),
  );
  assert.deepEqual(loadDrafts(storage, "owner-a", "session-a"), []);
});

test("storage failure preserves the in-memory draft and reports recovery unavailable", () => {
  const storage: DraftStorage = {
    getItem: () => null,
    setItem: () => { throw new Error("quota denied"); },
    removeItem: () => { throw new Error("privacy mode"); },
  };
  const draft = createDraft("owner-a", "session-a", "edit-set", { reps: "5" }, "mutation-3");

  assert.equal(saveDrafts(storage, "owner-a", "session-a", [draft]), false);
  assert.equal(draft.payload && (draft.payload as { reps: string }).reps, "5");
});

test("a queued write recovered after reload becomes retryable with the same mutation id", () => {
  const storage = new MemoryStorage();
  const saving = updateDraft(
    createDraft("owner-a", "session-a", "logSet", { set: { reps: 5 } }, "mutation-retry"),
    "saving",
  );
  saveDrafts(storage, "owner-a", "session-a", [saving]);

  const [recovered] = loadDrafts(storage, "owner-a", "session-a");

  assert.equal(recovered.status, "error");
  assert.equal(recovered.error, "Recovered unsaved entry; retry");
  assert.equal(recovered.mutationId, "mutation-retry");
});

test("deletion clears only the current owner's draft namespaces", () => {
  const storage = new MemoryStorage();
  saveDrafts(storage, "owner-a", "session-1", [createDraft("owner-a", "session-1", "edit-set", {})]);
  saveDrafts(storage, "owner-a", "session-2", [createDraft("owner-a", "session-2", "edit-set", {})]);
  saveDrafts(storage, "owner-b", "session-1", [createDraft("owner-b", "session-1", "edit-set", {})]);

  assert.equal(clearOwnerDrafts(storage, "owner-a"), true);
  assert.deepEqual(loadDrafts(storage, "owner-a", "session-1"), []);
  assert.deepEqual(loadDrafts(storage, "owner-a", "session-2"), []);
  assert.equal(loadDrafts(storage, "owner-b", "session-1").length, 1);
});
