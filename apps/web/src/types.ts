// Mirrors the JSON format of crates/sgm-core. Rust is the source of truth.

export type Frame = { x: number; y: number; w: number; h: number };

type LayerBase = {
  id: string;
  name?: string;
  frame: Frame;
  rotation?: number;
  opacity?: number;
  visible?: boolean;
  locked?: boolean;
  flip_x?: boolean;
  flip_y?: boolean;
  shadow?: Shadow;
  /** Layers sharing a group id are selected and moved together. */
  group?: string;
  /** In a video, when the layer shows; missing = the whole time. */
  time?: TimeRange;
  anim_in?: Anim;
  anim_out?: Anim;
};

/** Milliseconds on the video timeline, from start_ms up to, not including, end_ms. */
export type TimeRange = { start_ms: number; end_ms: number };

/** A piece of a source video on the main track. */
export type TransitionKind = "fade" | "dip" | "slide" | "wipe" | "zoom";
export type Transition = { kind: TransitionKind; duration_ms: number };
export type ClipFit = "contain" | "cover";
export type Clip = {
  id: string;
  asset: string;
  in_ms: number;
  out_ms: number;
  volume?: number;
  transition?: Transition;
  fit?: ClipFit;
  /** 1 = normal; 0.25 to 4. */
  speed?: number;
  /** A slow zoom across the clip. */
  zoom?: ClipZoom;
  /** Colour, crop, rotation and mirroring of the picture. */
  look?: ClipLook;
  /** A cut-out over the picture that hovers and moves more than it, for depth. */
  float?: ClipFloat;
};
/** A cut-out drawn over a clip; where it sits, in fractions of the frame. */
export type ClipFloat = { asset: string; x: number; y: number; w: number; h: number };
/** Crop (fractions of the source picture), then turn clockwise, then mirror, then colour. */
export type ClipLook = {
  adjust?: Adjust;
  crop?: Crop;
  rotate?: 0 | 90 | 180 | 270;
  flip?: boolean;
  /** Where the crop's centre goes over source time (ms), to keep a moving subject in view. */
  follow?: FollowPoint[];
};
export type FollowPoint = { t: number; x: number; y: number };
export type ClipZoom = "in" | "out" | "pan_left" | "pan_right" | "pan_up" | "pan_down";
export type AudioItem = {
  id: string;
  asset: string;
  start_ms: number;
  in_ms: number;
  out_ms: number;
  volume?: number;
  fade_in_ms?: number;
  fade_out_ms?: number;
};
export type Caption = { id: string; start_ms: number; end_ms: number; text: string; /** This line's own place, 0 (top) to 1 (bottom), instead of the style's. */ position?: number };
export type CaptionStyle = {
  font?: string;
  size: number;
  color: string;
  stroke?: { color: string; width: number };
  background?: string;
  position: number;
  bold?: boolean;
};
export type AnimKind = "fade" | "rise" | "slide" | "pop" | "zoom" | "type";
export type Anim = { kind: AnimKind; duration_ms: number };

/** A soft shadow under a layer: offset and blur in canvas pixels. */
export type Shadow = { color: string; x: number; y: number; blur: number };

export type TextContent = {
  type: "text";
  text: string;
  font_size: number;
  color: string;
  weight?: "regular" | "bold" | "extra_bold";
  align?: "left" | "center" | "right";
  line_height?: number;
  /** Outline around the letters. */
  stroke?: { color: string; width: number };
  /** -1 (smile ∪) to 1 (arch ∩). */
  curve?: number;
  /** Extra space between letters, as a fraction of the font size. */
  letter_spacing?: number;
  /** Font family; empty means Be Vietnam Pro. */
  font?: string;
};

export type ShapeContent = {
  type: "shape";
  shape: "rect" | "ellipse";
  fill: string;
  corner_radius?: number;
  stroke?: { color: string; width: number };
};

/** Part of an image to show, as fractions (0 to 1) of its width and height. */
export type Crop = { x: number; y: number; w: number; h: number };

/** Colour adjustments, each from -1 to 1. Missing means 0 (unchanged). */
export type Adjust = Partial<{ brightness: number; contrast: number; saturation: number; warmth: number }>;

/** Tone curves: [input, output] points from 0 to 1 for all colours, or one colour. */
export type Curves = Partial<Record<"rgb" | "red" | "green" | "blue", [number, number][]>>;

/** Shape an image is cut to. */
export type ImageMask = "rect" | "ellipse" | "heart" | "star" | "hexagon";

export type ImageContent = {
  type: "image";
  asset: string;
  fit?: "cover" | "contain" | "fill";
  crop?: Crop;
  adjust?: Adjust;
  mask?: ImageMask;
  corner_radius?: number;
  border?: { color: string; width: number };
  /** Sticker-style outline around the opaque pixels (for cut-outs). */
  outline?: { color: string; width: number };
  curves?: Curves;
};

/** A vector drawing (stickers): SVG-style paths in a view box, scaled to fit the frame. */
export type VectorContent = {
  type: "vector";
  view_box: [number, number];
  paths: { d: string; fill?: string; stroke?: { color: string; width: number } }[];
};

export type Layer = LayerBase & (TextContent | ShapeContent | ImageContent | VectorContent);

export type SgmDocument = {
  version: number;
  width: number;
  height: number;
  background: string;
  /** How long a video without clips plays. */
  duration_ms?: number;
  /** The main video track, played in order. */
  clips?: Clip[];
  audio?: AudioItem[];
  captions?: Caption[];
  caption_style?: CaptionStyle;
  /** Whole timeline rows switched off, in the preview and the exported file. */
  hidden?: Track[];
  layers: Layer[];
};
export type Track = "video" | "video_sound" | "audio" | "captions";

export type LayerPatch = Partial<{
  name: string;
  frame: Frame;
  rotation: number;
  opacity: number;
  visible: boolean;
  locked: boolean;
  text: string;
  color: string;
  flip_x: boolean;
  flip_y: boolean;
  shadow: Shadow | null;
  group: string;
  time: TimeRange | null;
  anim_in: Anim | null;
  anim_out: Anim | null;
  content: TextContent | ShapeContent | ImageContent | VectorContent;
}>;

export type Command =
  | { op: "add_layer"; layer: Layer; index?: number }
  | { op: "remove_layer"; id: string }
  | { op: "update_layer"; id: string; patch: LayerPatch }
  | { op: "move_layer"; id: string; index: number }
  | { op: "set_canvas"; width?: number; height?: number; background?: string }
  | { op: "add_clip"; clip: Clip; index?: number }
  | { op: "remove_clip"; id: string }
  | {
      op: "update_clip";
      id: string;
      in_ms?: number;
      out_ms?: number;
      volume?: number;
      transition?: Transition | null;
      fit?: ClipFit;
      speed?: number;
      zoom?: ClipZoom | null;
      look?: ClipLook;
      asset?: string;
    }
  | { op: "cut_range"; start_ms: number; end_ms: number }
  | { op: "add_audio"; item: AudioItem; index?: number }
  | { op: "remove_audio"; id: string }
  | {
      op: "update_audio";
      id: string;
      start_ms?: number;
      in_ms?: number;
      out_ms?: number;
      volume?: number;
      fade_in_ms?: number;
      fade_out_ms?: number;
    }
  | { op: "set_captions"; captions: Caption[] }
  | { op: "update_caption"; id: string; start_ms?: number; end_ms?: number; text?: string }
  | { op: "set_caption_style"; style: CaptionStyle | null }
  | { op: "set_track_hidden"; track: Track; hidden: boolean }
  | { op: "move_clip"; id: string; index: number }
  | { op: "split_clip"; id: string; at_ms: number; new_id: string }
  | { op: "set_duration"; duration_ms: number }
  | { op: "batch"; label?: string; commands: Command[] };

/** Splits a layer into its content part, for `update_layer` patches that replace content. */
export function contentOf(layer: Layer): TextContent | ShapeContent | ImageContent | VectorContent {
  const {
    id: _id,
    name: _n,
    frame: _f,
    rotation: _r,
    opacity: _o,
    visible: _v,
    locked: _l,
    flip_x: _fx,
    flip_y: _fy,
    shadow: _s,
    group: _g,
    time: _t,
    anim_in: _ai,
    anim_out: _ao,
    ...content
  } = layer;
  return content as TextContent | ShapeContent | ImageContent | VectorContent;
}
