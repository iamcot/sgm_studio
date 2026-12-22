// Saving and opening files. In the browser a save is a download; in the desktop app the
// webview can't download, so the bytes go to the native Save dialog (see save_file in
// apps/desktop/src-tauri/src/lib.rs). Opening uses a file input, which works in both.

export type FileKind = "png" | "jpg" | "pdf" | "zip" | "sgm" | "mp4" | "srt";

const MIME: Record<FileKind, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  pdf: "application/pdf",
  zip: "application/zip",
  sgm: "application/zip",
  mp4: "video/mp4",
  srt: "text/plain",
};

export const isDesktop = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** Saves bytes under a suggested name. Returns where it went, or null if the user cancelled. */
export async function saveBytes(bytes: Uint8Array, name: string, kind: FileKind): Promise<string | null> {
  if (isDesktop()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<string | null>("save_file", bytes, {
      headers: { "x-file-name": encodeURIComponent(name), "x-file-kind": kind },
    });
  }
  const blob = new Blob([bytes as BlobPart], { type: MIME[kind] });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return name;
}

/** Lets the user pick files. Resolves with an empty list when they cancel. */
export function pickFiles(accept: string, multiple = false): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.multiple = multiple;
    input.addEventListener("change", () => resolve(Array.from(input.files ?? [])));
    input.addEventListener("cancel", () => resolve([]));
    input.click();
  });
}
