// The library: one folder the user picks, shared by Hình and Video. In the desktop app the
// folder is reached through Rust (apps/desktop/src-tauri/src/library.rs); in Chrome and Edge
// through the File System Access API, which asks for permission again in each visit.
import { isDesktop } from "./files";

export type LibKind = "image" | "video" | "audio";
export type LibEntry = { path: string; name: string; kind: LibKind; size: number; modified: number };

/** Subfolders made in a new library, by what goes in them. */
export const LIB_FOLDERS = { image: "Ảnh", video: "Video", audio: "Nhạc", voice: "Giọng đọc" } as const;

export const kindOf = (name: string): LibKind | null => {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (["png", "jpg", "jpeg", "webp", "gif", "bmp"].includes(ext)) return "image";
  if (["mp4", "mov", "m4v", "webm", "mkv"].includes(ext)) return "video";
  if (["mp3", "m4a", "wav", "ogg", "aac", "flac", "opus"].includes(ext)) return "audio";
  return null;
};

const MIME: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", bmp: "image/bmp",
  mp4: "video/mp4", mov: "video/quicktime", m4v: "video/mp4", webm: "video/webm", mkv: "video/x-matroska",
  mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", ogg: "audio/ogg", aac: "audio/aac", flac: "audio/flac", opus: "audio/ogg",
};
const mimeOf = (name: string) => MIME[name.toLowerCase().split(".").pop() ?? ""] ?? "application/octet-stream";

/** Whether this browser can open a folder at all. */
export const librarySupported = () => isDesktop() || "showDirectoryPicker" in window;

// --- Browser: the folder handle is kept in IndexedDB between visits. ---

type DirHandle = FileSystemDirectoryHandle & {
  queryPermission?: (o: { mode: string }) => Promise<PermissionState>;
  requestPermission?: (o: { mode: string }) => Promise<PermissionState>;
  values?: () => AsyncIterable<FileSystemHandle>;
};

function idb<T>(run: (s: IDBObjectStore) => IDBRequest<T>, write = false): Promise<T> {
  return new Promise((ok, fail) => {
    const open = indexedDB.open("sgm-studio", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("kv");
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction("kv", write ? "readwrite" : "readonly");
      const req = run(tx.objectStore("kv"));
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
    };
  });
}

let handle: DirHandle | null = null;

/** The library folder's name, whether it can be used now, or null when none is set. */
export async function libraryState(): Promise<{ name: string; ready: boolean } | null> {
  if (isDesktop()) {
    const { invoke } = await import("@tauri-apps/api/core");
    const root = await invoke<string | null>("library_root");
    return root ? { name: root, ready: true } : null;
  }
  if (!("showDirectoryPicker" in window)) return null;
  handle ??= ((await idb((s) => s.get("library")).catch(() => null)) as DirHandle | null) ?? null;
  if (!handle) return null;
  const p = (await handle.queryPermission?.({ mode: "readwrite" })) ?? "granted";
  return { name: handle.name, ready: p === "granted" };
}

/** In a browser, asks again for the folder chosen last time (needs a click). */
export async function reopenLibrary(): Promise<boolean> {
  if (!handle) return false;
  return (await handle.requestPermission?.({ mode: "readwrite" })) === "granted";
}

/** Lets the user choose the library folder; makes its subfolders. Null when cancelled. */
export async function pickLibrary(): Promise<string | null> {
  if (isDesktop()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<string | null>("library_pick");
  }
  try {
    const h = (await (window as unknown as { showDirectoryPicker: (o: object) => Promise<DirHandle> }).showDirectoryPicker({
      mode: "readwrite",
      id: "sgm-library",
    })) as DirHandle;
    for (const sub of Object.values(LIB_FOLDERS)) await h.getDirectoryHandle(sub, { create: true });
    handle = h;
    await idb((s) => s.put(h, "library"), true);
    return h.name;
  } catch {
    return null;
  }
}

async function walk(dir: DirHandle, prefix: string, depth: number, out: LibEntry[]) {
  for await (const item of dir.values!()) {
    if (item.name.startsWith(".")) continue;
    if (item.kind === "directory") {
      if (depth < 3) await walk(item as DirHandle, `${prefix}${item.name}/`, depth + 1, out);
      continue;
    }
    const kind = kindOf(item.name);
    if (!kind) continue;
    const f = await (item as FileSystemFileHandle).getFile();
    out.push({ path: prefix + item.name, name: item.name, kind, size: f.size, modified: f.lastModified });
  }
}

/** Every picture, video and sound in the library, newest first. */
export async function listLibrary(): Promise<LibEntry[]> {
  if (isDesktop()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<LibEntry[]>("library_list");
  }
  if (!handle) return [];
  const out: LibEntry[] = [];
  await walk(handle, "", 0, out);
  return out.sort((a, b) => b.modified - a.modified);
}

/** One library file, ready to use like a picked file. */
export async function readLibrary(e: LibEntry): Promise<File> {
  if (isDesktop()) {
    const { invoke } = await import("@tauri-apps/api/core");
    const bytes = await invoke<ArrayBuffer>("library_read", { path: e.path });
    return new File([bytes], e.name, { type: mimeOf(e.name), lastModified: e.modified });
  }
  if (!handle) throw new Error("Chưa mở thư viện");
  const parts = e.path.split("/");
  let dir: FileSystemDirectoryHandle = handle;
  for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p);
  return (await dir.getFileHandle(parts[parts.length - 1])).getFile();
}

/** Saves a file into a library subfolder under a free name; returns its path, or null without a library. */
export async function saveToLibrary(folder: string, name: string, data: Blob | Uint8Array): Promise<string | null> {
  const blob = data instanceof Blob ? data : new Blob([data as BlobPart]);
  if (isDesktop()) {
    const { invoke } = await import("@tauri-apps/api/core");
    if (!(await invoke<string | null>("library_root"))) return null;
    return invoke<string>("library_write", new Uint8Array(await blob.arrayBuffer()), {
      headers: { "x-dir": encodeURIComponent(folder), "x-name": encodeURIComponent(name) },
    });
  }
  const st = await libraryState();
  if (!handle || !st?.ready) return null;
  const dir = await handle.getDirectoryHandle(folder, { create: true });
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  let free = name;
  for (let n = 2; ; n++) {
    try {
      await dir.getFileHandle(free);
      free = `${stem}-${n}${ext}`;
    } catch {
      break;
    }
  }
  const w = await (await dir.getFileHandle(free, { create: true })).createWritable();
  await w.write(blob);
  await w.close();
  return `${folder}/${free}`;
}

/** A short file name from a sentence: "Hàng về rồi nè!" → "hang-ve-roi-ne". */
export function slug(text: string, max = 40): string {
  return (
    text
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, max)
      .replace(/-+$/, "") || "tep"
  );
}
