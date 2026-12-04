/** A point on a variable-width pen trajectory, in source font units. */
export type BrushPoint = [x: number, y: number, width: number];
/** An elliptic terminal attached to a trajectory point; angle is in radians. */
export type BrushNib = [pointIndex: number, dx: number, dy: number, major: number, minor: number, angle: number];

/** Vara-compatible stroke format with optional sampled pen widths. */
export interface FontPath {
  d: string;
  mx: number;
  my: number;
  points?: BrushPoint[];
  nibs?: BrushNib[];
}

export interface FontGlyph {
  paths: FontPath[];
  w: number;
}

export interface FontData {
  c: Record<string, FontGlyph>;
  p: {
    tf: number;
    lh: number;
    space: number;
    /** For sampled fonts, the reference width scaled by the canvas px control. */
    bsw: number;
    /** Retain original advances and side bearings for connected script fonts. */
    preserveBearings?: boolean;
    slc?: string;
    slj?: string;
    s?: number;
  };
}

export interface LinearGradient {
  from: string;
  to: string;
  angle: number;
}

export interface RenderSettings {
  fontId: string;
  fontSize: number;
  /** Stroke width in final SVG canvas pixels. */
  strokeWidth: number;
  /** Speed multiplier: 1 is normal; 2 is twice as fast. */
  speed: number;
  color: string;
  inkGradient?: LinearGradient | null;
  /** Baseline distance as a multiple of fontSize. */
  lineHeight: number;
  alignment: 'left' | 'center' | 'right';
  background: string;
  backgroundGradient?: LinearGradient;
  backgroundImage?: string;
  loop: boolean;
  /** Erase in writing order after holding the completed drawing. */
  erase?: boolean;
  /** Erasing speed multiplier, independent of writing speed; defaults to 1. */
  eraseSpeed?: number;
  /** Seconds to hold the completed drawing before erasing; defaults to 1. */
  holdDuration?: number;
  /** Seconds to hold the empty canvas before repeating; defaults to 1. */
  blankDuration?: number;
  width: number;
  padding: number;
}

export type InlineStyle = Partial<Pick<RenderSettings, 'fontId' | 'fontSize' | 'strokeWidth' | 'speed' | 'color' | 'inkGradient'>>;

/** Half-open range in the editor's original UTF-16 text. */
export interface TextRun {
  start: number;
  end: number;
  style: InlineStyle;
}

export interface ParagraphAlignment {
  index: number;
  alignment: RenderSettings['alignment'];
}

export interface TextFormatting {
  runs: TextRun[];
  paragraphs: ParagraphAlignment[];
}

export interface Stroke {
  d: string;
  transform: string;
  /** Original, unscaled SVG path length (also used for dash values). */
  length: number;
  /** Seconds from the beginning of the complete scene. */
  start: number;
  end: number;
  brush?: BrushGeometry;
  origin?: { x: number; y: number };
  appearance?: {
    scale: number;
    strokeWidth: number;
    color: string;
    inkGradient?: LinearGradient;
    gradientId?: string;
  };
}

export interface BrushSegment {
  from: BrushPoint;
  to: BrushPoint;
  /** Fractions of this stroke's drawing duration. */
  start: number;
  end: number;
}

export interface BrushStamp {
  x: number;
  y: number;
  rx: number;
  ry: number;
  angle: number;
  at: number;
}

export interface BrushGeometry {
  segments: BrushSegment[];
  stamps: BrushStamp[];
  length: number;
  bounds: { left: number; right: number; top: number; bottom: number };
}

export interface Scene {
  width: number;
  height: number;
  strokes: Stroke[];
  /** Writing duration; holding and erasing phases are derived from settings. */
  duration: number;
  text: string;
  unsupported: string[];
  settings: RenderSettings;
  /** Conversion factor from source font coordinates to canvas pixels. */
  scale: number;
  fontIds?: string[];
  inkGradients?: {
    id: string;
    gradient: LinearGradient;
    bounds: { x: number; y: number; width: number; height: number };
  }[];
}
