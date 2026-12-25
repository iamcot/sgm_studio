// Work in progress, kept on this computer so closing or rebuilding the app loses nothing
// (25/12/2026: the owner lost the sales video he was making each time the app was rebuilt).
// Both documents (Hình and Video), the video's media files and the sales video dialog go into
// IndexedDB a few seconds after each change, and come back when the app opens. The undo history
// does not: it starts again from the reopened state.

const DB = "sgm-autosave";
const STORE = "kv";

let opening: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  if (!opening)
    opening = new Promise((ok, fail) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => ok(r.result);
      r.onerror = () => fail(r.error);
    });
  return opening;
}

async function run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((ok, fail) => {
    const t = d.transaction(STORE, mode);
    const r = f(t.objectStore(STORE));
    t.oncomplete = () => ok(r.result);
    t.onerror = () => fail(t.error);
    t.onabort = () => fail(t.error);
  });
}

export const kvGet = <T>(key: string) => run<T | undefined>("readonly", (s) => s.get(key) as IDBRequest<T | undefined>);
export const kvPut = (key: string, value: unknown) => run("readwrite", (s) => s.put(value, key));
export const kvDel = (key: string) => run("readwrite", (s) => s.delete(key));
export const kvKeys = () => run<IDBValidKey[]>("readonly", (s) => s.getAllKeys());

/** What was open: each side's project (without media files) and the media ids it needs. */
export type SavedWork = {
  at: number;
  mode: "image" | "video";
  image?: Uint8Array;
  video?: Uint8Array;
  media: string[];
};

/** One media file of the video, kept once under its id. */
export type SavedMedia = { name: string; kind: "video" | "audio" | "image"; file: Blob };

const WORK = "work";
const DRAFT = "draft:product";
const mediaKey = (id: string) => `media:${id}`;

export const loadWork = () => kvGet<SavedWork>(WORK).catch(() => undefined);
export const loadMedia = (id: string) => kvGet<SavedMedia>(mediaKey(id)).catch(() => undefined);
export const loadDraft = <T>() => kvGet<T>(DRAFT).catch(() => undefined);
export const saveDraft = (d: unknown) => kvPut(DRAFT, d).catch(() => undefined);
export const forgetDraft = () => kvDel(DRAFT).catch(() => undefined);

/** Media ids already written, so each file is written once. */
const written = new Set<string>();

/**
 * Saves the work: the projects, any media file not saved yet, and drops saved files no longer
 * used. A failure (a full disk, private browsing) is ignored: the app keeps working as before.
 */
export async function saveWork(w: SavedWork, files: Record<string, SavedMedia>): Promise<void> {
  try {
    for (const id of w.media) {
      if (written.has(id) || !files[id]) continue;
      await kvPut(mediaKey(id), files[id]);
      written.add(id);
    }
    await kvPut(WORK, w);
    const keep = new Set(w.media.map(mediaKey));
    for (const k of await kvKeys()) {
      if (typeof k === "string" && k.startsWith("media:") && !keep.has(k)) {
        await kvDel(k);
        written.delete(k.slice(6));
      }
    }
  } catch {
    /* nothing to do: autosave is a safety net */
  }
}

/** Marks media read back at start as already saved. */
export const markWritten = (ids: string[]) => ids.forEach((id) => written.add(id));
