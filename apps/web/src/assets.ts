/** Where the UI can show a stored image (for the crop view), and its size. */
export type AssetInfo = { url: string; width: number; height: number };

export function pngUrl(png: Uint8Array): string {
  return URL.createObjectURL(new Blob([new Uint8Array(png)], { type: "image/png" }));
}
