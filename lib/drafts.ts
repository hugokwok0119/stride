export type DraftStatus = "pending" | "saving" | "error" | "saved";

export interface JournalDraft {
  ownerId: string;
  sessionId: string;
  mutationId: string;
  action: string;
  payload: unknown;
  status: DraftStatus;
  error?: string;
}

export interface DraftStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface IndexedDraftStorage extends DraftStorage {
  readonly length: number;
  key(index: number): string | null;
}

export function draftKey(ownerId: string, sessionId: string) {
  return `stride:drafts:${encodeURIComponent(ownerId)}:${encodeURIComponent(sessionId)}`;
}

export function createDraft(
  ownerId: string,
  sessionId: string,
  action: string,
  payload: unknown,
  mutationId = crypto.randomUUID(),
): JournalDraft {
  return { ownerId, sessionId, mutationId, action, payload, status: "pending" };
}

export function updateDraft(
  draft: JournalDraft,
  status: DraftStatus,
  error?: string,
): JournalDraft {
  return { ...draft, status, ...(error ? { error } : { error: undefined }) };
}

export function hasUnsavedDrafts(drafts: JournalDraft[]) {
  return drafts.some(({ status }) => status !== "saved");
}

export function saveDrafts(
  storage: DraftStorage,
  ownerId: string,
  sessionId: string,
  drafts: JournalDraft[],
) {
  try {
    const key = draftKey(ownerId, sessionId);
    if (drafts.length === 0) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify(drafts));
    return true;
  } catch {
    return false;
  }
}

export function loadDrafts(
  storage: DraftStorage,
  ownerId: string,
  sessionId: string,
): JournalDraft[] {
  try {
    const value = JSON.parse(storage.getItem(draftKey(ownerId, sessionId)) ?? "[]");
    if (!Array.isArray(value)) return [];
    return value.every(
      (draft): draft is JournalDraft =>
        draft?.ownerId === ownerId &&
        draft?.sessionId === sessionId &&
        typeof draft?.mutationId === "string" &&
        typeof draft?.action === "string" &&
        ["pending", "saving", "error", "saved"].includes(draft?.status),
    )
      ? value.map((draft: JournalDraft) =>
          (draft.action === "logSet" || draft.action === "logInterval") &&
          (draft.status === "pending" || draft.status === "saving")
            ? updateDraft(draft, "error", "Recovered unsaved entry; retry")
            : draft,
        )
      : [];
  } catch {
    return [];
  }
}

export function clearOwnerDrafts(storage: IndexedDraftStorage, ownerId: string) {
  try {
    const prefix = `stride:drafts:${encodeURIComponent(ownerId)}:`;
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter(
      (key): key is string => Boolean(key?.startsWith(prefix)),
    );
    keys.forEach((key) => storage.removeItem(key));
    return true;
  } catch {
    return false;
  }
}
