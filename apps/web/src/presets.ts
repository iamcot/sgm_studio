// Ready-made canvas sizes, in pixels.
export type CanvasPreset = { id: string; label: string; note: string; w: number; h: number };

export const CANVAS_PRESETS: CanvasPreset[] = [
  { id: "square", label: "Vuông 1:1", note: "Ảnh sản phẩm Shopee, bài đăng vuông", w: 1080, h: 1080 },
  { id: "portrait", label: "Dọc 4:5", note: "Bài đăng dọc trên mạng xã hội", w: 1080, h: 1350 },
  { id: "story", label: "Story 9:16", note: "TikTok, Reels, Story", w: 1080, h: 1920 },
  { id: "landscape", label: "Ngang 1.91:1", note: "Ảnh kèm link, quảng cáo ngang", w: 1200, h: 628 },
  { id: "cover", label: "Ảnh bìa ngang", note: "Ảnh bìa trang, banner dài", w: 1640, h: 624 },
  { id: "a4", label: "A4 dọc", note: "In tờ rơi (150 dpi)", w: 1240, h: 1754 },
];
