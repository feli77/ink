import { exportSvg } from './export';
import { eraseSpeedMultiplier, getTimeline, holdSeconds, MAX_PLAYBACK_SPEED } from './timeline';
import { createBrush } from './brush';
import type { BrushGeometry, FontData, FontGlyph, FontPath, InlineStyle, RenderSettings, Scene, Stroke, TextFormatting } from './types';

export type { FontData, RenderSettings, Scene, Stroke } from './types';

export const MIN_FONT_SIZE = 10;

const SVG_NS = 'http://www.w3.org/2000/svg';
const fontRequests = new Map<string, Promise<FontData>>();
const metricCache = new WeakMap<FontData, FontMetrics>();

interface MeasuredPath extends FontPath {
  length: number;
  brush?: BrushGeometry;
}

interface GlyphMetrics {
  paths: MeasuredPath[];
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
}

interface FontMetrics {
  glyphs: Map<string, GlyphMetrics>;
  top: number;
  bottom: number;
  widthScale: number;
  overhang: number;
}

interface MeasuredStyle {
  fontId: string;
  fontSize: number;
  speed: number;
  appearance: NonNullable<Stroke['appearance']>;
  metrics: FontMetrics;
  margin: number;
  space: number;
  gap: number;
  preserveBearings: boolean;
}

interface Character {
  value: string;
  style: MeasuredStyle;
  glyph?: GlyphMetrics;
  advance: number;
}

interface Line {
  characters: Character[];
  width: number;
  alignment: RenderSettings['alignment'];
}

/** Font downloads are shared, while failures remain retryable. */
export function loadFont(url: string): Promise<FontData> {
  const existing = fontRequests.get(url);
  if (existing) return existing;
  const request = fetch(url)
    .then(async (response) => {
      if (!response.ok) throw new Error(`Font request failed (${response.status})`);
      const value: unknown = await response.json();
      if (!isFontData(value)) throw new Error('Invalid stroke font');
      return value;
    })
    .catch((error: unknown) => {
      fontRequests.delete(url);
      throw error;
    });
  fontRequests.set(url, request);
  return request;
}

function isFontData(value: unknown): value is FontData {
  if (!value || typeof value !== 'object') return false;
  const font = value as Partial<FontData>;
  if (!font.c || !font.p || !(font.p.tf > 0) || !Number.isFinite(font.p.tf) || !(font.p.space > 0) || !Number.isFinite(font.p.space)) return false;
  if (font.p.preserveBearings !== undefined && typeof font.p.preserveBearings !== 'boolean') return false;
  return Object.values(font.c).every((glyph: FontGlyph) =>
    Number.isFinite(glyph.w) && Array.isArray(glyph.paths) && glyph.paths.every((path) =>
      typeof path.d === 'string' && Number.isFinite(path.mx) && Number.isFinite(path.my)
        && (path.points === undefined || (font.p!.bsw > 0 && Number.isFinite(font.p!.bsw)
          && Array.isArray(path.points) && path.points.length > 0
          && path.points.every(point => Array.isArray(point) && point.length === 3 && point.every(Number.isFinite) && point[2] >= 0)))
        && (path.nibs === undefined || (path.points !== undefined && Array.isArray(path.nibs)
          && path.nibs.every(nib => Array.isArray(nib) && nib.length === 6 && nib.every(Number.isFinite)
            && Number.isInteger(nib[0]) && nib[0] >= 0 && nib[0] < path.points!.length && nib[3] > 0 && nib[4] > 0))),
    ),
  );
}

const textSubstitutions: Record<string, string> = {
  '\r\n': '\n', '\r': '\n', '\t': '    ',
  '‘': "'", '’': "'", '‚': "'", '‛': "'",
  '“': '"', '”': '"', '„': '"', '‟': '"',
  '‐': '-', '‑': '-', '‒': '-', '–': '-', '—': '-', '―': '-', '−': '-',
  '…': '...', '\u00a0': ' ', '\u202f': ' ',
};

/** Each normalized piece retains the original UTF-16 offset of its source. */
function* normalizedPieces(input: string) {
  for (const match of input.matchAll(/\r\n|./gsu)) {
    yield { offset: match.index, text: textSubstitutions[match[0]] ?? match[0] };
  }
}

export function normalizeText(text: string): string {
  return Array.from(normalizedPieces(text), piece => piece.text).join('');
}

function finiteClamp(value: number, minimum: number, maximum: number, fallback: number): number {
  return Number.isFinite(value) ? Math.min(maximum, Math.max(minimum, value)) : fallback;
}

function sanitizeSettings(settings: RenderSettings): RenderSettings {
  const width = finiteClamp(settings.width, 128, 8192, 640);
  return {
    ...settings,
    width,
    fontSize: finiteClamp(settings.fontSize, MIN_FONT_SIZE, 240, 56),
    strokeWidth: finiteClamp(settings.strokeWidth, 0.2, 24, 1.8),
    speed: finiteClamp(settings.speed, 0.1, MAX_PLAYBACK_SPEED, 1),
    lineHeight: finiteClamp(settings.lineHeight, 0.8, 3, 1.65),
    padding: finiteClamp(settings.padding, 0, width / 2 - 1, 32),
    alignment: ['left', 'center', 'right'].includes(settings.alignment) ? settings.alignment : 'left',
    erase: settings.erase === true,
    eraseSpeed: eraseSpeedMultiplier(settings.eraseSpeed),
    holdDuration: holdSeconds(settings.holdDuration),
    blankDuration: holdSeconds(settings.blankDuration),
  };
}

function measureFont(font: FontData, widthScale: number): FontMetrics {
  const cached = metricCache.get(font);
  if (cached?.widthScale === widthScale) return cached;
  // An attached, hidden SVG gives consistent getBBox results across browsers.
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.cssText = 'position:fixed;left:-10000px;top:-10000px;width:1px;height:1px;visibility:hidden;pointer-events:none';
  document.body.append(svg);
  const glyphs = new Map<string, GlyphMetrics>();
  let top = 0;
  let bottom = 0;
  let overhang = 0;
  try {
    for (const [code, source] of Object.entries(font.c)) {
      let left = Infinity;
      let right = -Infinity;
      let glyphTop = Infinity;
      let glyphBottom = -Infinity;
      const paths = source.paths.map((sourcePath) => {
        if (sourcePath.points) {
          const brush = createBrush(sourcePath.points, sourcePath.nibs ?? [], widthScale);
          left = Math.min(left, brush.bounds.left + sourcePath.mx);
          right = Math.max(right, brush.bounds.right + sourcePath.mx);
          glyphTop = Math.min(glyphTop, brush.bounds.top - sourcePath.my);
          glyphBottom = Math.max(glyphBottom, brush.bounds.bottom - sourcePath.my);
          return { ...sourcePath, length: brush.length, brush };
        }
        const path = document.createElementNS(SVG_NS, 'path');
        path.setAttribute('d', sourcePath.d);
        svg.append(path);
        const box = path.getBBox();
        const length = path.getTotalLength();
        path.remove();
        // getBBox excludes a path's own transform; apply Vara's mx / -my here.
        left = Math.min(left, box.x + sourcePath.mx);
        right = Math.max(right, box.x + box.width + sourcePath.mx);
        glyphTop = Math.min(glyphTop, box.y - sourcePath.my);
        glyphBottom = Math.max(glyphBottom, box.y + box.height - sourcePath.my);
        return { ...sourcePath, length };
      });
      if (!paths.length) continue;
      glyphs.set(String.fromCodePoint(Number(code)), {
        paths,
        left,
        right,
        top: glyphTop,
        bottom: glyphBottom,
        width: font.p.preserveBearings ? source.w : Math.max(right - left, source.w),
      });
      overhang = Math.max(overhang, -left, right - source.w);
      top = Math.min(top, glyphTop);
      bottom = Math.max(bottom, glyphBottom);
    }
  } finally {
    svg.remove();
  }
  const metrics = { glyphs, top, bottom, widthScale, overhang };
  metricCache.set(font, metrics);
  return metrics;
}

function measureStyles(baseFont: FontData, settings: RenderSettings, formatting?: TextFormatting, resolveFont?: (id: string) => FontData | undefined) {
  const fontMetrics = new Map<FontData, { variableWidth: boolean; variants: Map<number, FontMetrics> }>();
  function measureStyle(overrides: InlineStyle = {}, gradientId?: string): MeasuredStyle {
    const fontId = overrides.fontId ?? settings.fontId;
    const requestedFont = fontId === settings.fontId ? baseFont : resolveFont?.(fontId);
    const font = requestedFont ?? baseFont;
    const fontSize = finiteClamp(overrides.fontSize ?? settings.fontSize, MIN_FONT_SIZE, 240, settings.fontSize);
    const strokeWidth = finiteClamp(overrides.strokeWidth ?? settings.strokeWidth, 0.2, 24, settings.strokeWidth);
    const speed = finiteClamp(overrides.speed ?? settings.speed, 0.1, MAX_PLAYBACK_SPEED, settings.speed);
    const inkGradient = (overrides.inkGradient === undefined ? settings.inkGradient : overrides.inkGradient) ?? undefined;
    const scale = fontSize / font.p.tf;
    let measurement = fontMetrics.get(font);
    if (!measurement) {
      measurement = {
        variableWidth: Object.values(font.c).some(glyph => glyph.paths.some(path => path.points)),
        variants: new Map(),
      };
      fontMetrics.set(font, measurement);
    }
    const widthScale = measurement.variableWidth ? strokeWidth / (scale * font.p.bsw) : 0;
    let metrics = measurement.variants.get(widthScale);
    if (!metrics) {
      metrics = measureFont(font, widthScale);
      measurement.variants.set(widthScale, metrics);
    }
    const preserveBearings = font.p.preserveBearings === true;
    return {
      fontId: requestedFont ? fontId : settings.fontId,
      fontSize, speed, metrics, preserveBearings,
      appearance: { scale, strokeWidth, color: overrides.color ?? settings.color, inkGradient, gradientId },
      margin: strokeWidth / 2 + 1 + (preserveBearings ? metrics.overhang * scale : 0),
      space: font.p.space * scale,
      gap: preserveBearings ? 0 : Math.max(0.5 * scale, strokeWidth * 0.35),
    };
  }

  const base = measureStyle();
  let gradientId: string | undefined;
  const runs = (formatting?.runs ?? []).map((run, index, original) => {
    const previous = original[index - 1];
    const before = previous?.style.inkGradient;
    const gradient = run.style.inkGradient;
    if (!(previous?.end === run.start && before && gradient
      && before.from === gradient.from && before.to === gradient.to && before.angle === gradient.angle)) {
      gradientId = gradient ? `run-${index}` : undefined;
    }
    return { start: run.start, end: run.end, style: measureStyle(run.style, gradientId) };
  });
  return { base, runs };
}

function measureCharacter(value: string, style: MeasuredStyle, unsupported: Set<string>): Character {
  if (value !== ' ' && !style.metrics.glyphs.has(value)) {
    unsupported.add(value);
    value = '?';
  }
  const glyph = style.metrics.glyphs.get(value);
  let advance = style.space;
  if (value !== ' ' && glyph) {
    const width = glyph.width * style.appearance.scale;
    advance = style.preserveBearings ? width : Math.max(width, style.fontSize * 0.055 + style.appearance.strokeWidth) + style.gap;
  }
  return { value, style, glyph, advance };
}

function wrapParagraph(paragraph: Character[], alignment: RenderSettings['alignment'], availableWidth: number): Line[] {
  const lines: Line[] = [];
  let line: Line = { characters: [], width: 0, alignment };
  function finishLine(): void {
    lines.push(line);
    line = { characters: [], width: 0, alignment };
  }
  function append(character: Character): void {
    if (line.width > 0 && line.width + character.advance > availableWidth + 0.001) finishLine();
    line.characters.push(character);
    line.width += character.advance;
  }

  let pendingSpaces: Character[] = [];
  let spaceWidth = 0;
  for (let index = 0; index < paragraph.length;) {
    const start = index;
    const spaces = paragraph[index].value === ' ';
    let tokenWidth = 0;
    do {
      tokenWidth += paragraph[index++].advance;
    } while (index < paragraph.length && (paragraph[index].value === ' ') === spaces);
    if (spaces) {
      pendingSpaces = paragraph.slice(start, index);
      spaceWidth = tokenWidth;
      continue;
    }
    if (line.characters.length && line.width + spaceWidth + tokenWidth > availableWidth) {
      finishLine();
    } else {
      pendingSpaces.forEach(append);
    }
    pendingSpaces = [];
    spaceWidth = 0;
    for (let cursor = start; cursor < index; cursor++) append(paragraph[cursor]);
  }
  // Keep intentional trailing whitespace without creating an extra line for it.
  for (const character of pendingSpaces) {
    if (line.width + character.advance > availableWidth) break;
    append(character);
  }
  finishLine();
  return lines;
}

function measureLine(line: Line, base: MeasuredStyle) {
  const first = line.characters[0]?.style ?? base;
  let top = first.metrics.top * first.appearance.scale;
  let bottom = first.metrics.bottom * first.appearance.scale;
  let fontSize = first.fontSize;
  let strokeWidth = first.appearance.strokeWidth;
  for (const { style } of line.characters) {
    top = Math.min(top, style.metrics.top * style.appearance.scale);
    bottom = Math.max(bottom, style.metrics.bottom * style.appearance.scale);
    fontSize = Math.max(fontSize, style.fontSize);
    strokeWidth = Math.max(strokeWidth, style.appearance.strokeWidth);
  }
  return { top, inkHeight: bottom - top, fontSize, strokeWidth };
}

/** Layout and time allocation are deterministic for the text and its styles. */
export function createScene(
  font: FontData,
  input: string,
  initialSettings: RenderSettings,
  formatting?: TextFormatting,
  resolveFont?: (fontId: string) => FontData | undefined,
): Scene {
  const settings = sanitizeSettings(initialSettings);
  const { base, runs } = measureStyles(font, settings, formatting, resolveFont);
  const unsupported = new Set<string>();
  const normalized: string[] = [];
  const paragraphs: Character[][] = [[]];
  let paragraph = paragraphs[0];
  let margin = base.margin;
  let largestCharacter = 0;
  let runIndex = 0;

  for (const piece of normalizedPieces(input)) {
    normalized.push(piece.text);
    if (piece.text === '\n') {
      paragraph = [];
      paragraphs.push(paragraph);
      continue;
    }
    while (runIndex < runs.length && runs[runIndex].end <= piece.offset) runIndex++;
    const run = runs[runIndex];
    const style = run && run.start <= piece.offset ? run.style : base;
    margin = Math.max(margin, style.margin);
    for (const value of piece.text) {
      const character = measureCharacter(value, style, unsupported);
      largestCharacter = Math.max(largestCharacter, character.advance);
      paragraph.push(character);
    }
  }

  // Keep an oversized glyph on the page even if it outgrows the requested width.
  const inset = settings.padding + margin;
  const width = Math.max(settings.width, largestCharacter + inset * 2);
  const availableWidth = width - inset * 2;
  const alignments = new Map(formatting?.paragraphs.map(item => [item.index, item.alignment]));
  const lines = paragraphs.flatMap((characters, index) =>
    wrapParagraph(characters, alignments.get(index) ?? settings.alignment, availableWidth),
  );

  const strokes: Stroke[] = [];
  const fontIds = new Set<string>();
  type Gradient = NonNullable<Scene['inkGradients']>[number];
  const gradients = new Map<string, Gradient>();
  let time = 0;
  let lineTop = inset;
  let height = 0;
  for (const [lineIndex, line] of lines.entries()) {
    const { top, inkHeight, fontSize, strokeWidth } = measureLine(line, base);
    const alignOffset = line.alignment === 'center' ? (availableWidth - line.width) / 2
      : line.alignment === 'right' ? availableWidth - line.width : 0;
    let penX = inset + alignOffset;
    const originY = lineTop - top;
    for (const { value, style, glyph, advance } of line.characters) {
      const { speed, appearance } = style;
      const { scale, inkGradient, gradientId } = appearance;
      const glyphX = penX;
      penX += advance;
      if (!glyph) {
        time += 0.075 / speed;
        continue;
      }
      const extraWidth = (advance - style.gap - glyph.width * scale) / 2;
      const originX = glyphX + (style.preserveBearings ? 0 : extraWidth - glyph.left * scale);
      if (inkGradient && gradientId) {
        const halfWidth = appearance.strokeWidth / 2;
        const previous = gradients.get(gradientId)?.bounds;
        const left = Math.min(originX + glyph.left * scale - halfWidth, previous?.x ?? Infinity);
        const right = Math.max(originX + glyph.right * scale + halfWidth, previous ? previous.x + previous.width : -Infinity);
        const top = Math.min(originY + glyph.top * scale - halfWidth, previous?.y ?? Infinity);
        const bottom = Math.max(originY + glyph.bottom * scale + halfWidth, previous ? previous.y + previous.height : -Infinity);
        gradients.set(gradientId, {
          id: gradientId, gradient: inkGradient,
          bounds: { x: left, y: top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) },
        });
      }
      for (const path of glyph.paths) {
        if (path.length <= 0) continue;
        const duration = Math.max(0.018 / speed, path.length * scale / (210 * speed));
        strokes.push({
          d: path.d,
          transform: `translate(${originX} ${originY}) scale(${scale}) translate(${path.mx} ${-path.my})`,
          length: path.length,
          start: time,
          end: time + duration,
          ...(path.brush ? { brush: path.brush } : {}),
          ...(style !== base ? { appearance } : {}),
          ...(inkGradient ? { origin: { x: originX + path.mx * scale, y: originY - path.my * scale } } : {}),
        });
        fontIds.add(style.fontId);
        time += duration + 0.018 / speed;
      }
      time += (/[.,!?:;]/.test(value) ? 0.15 : 0.035) / speed;
    }
    height = lineTop + Math.max(fontSize, inkHeight) + inset;
    lineTop += Math.max(fontSize * settings.lineHeight, inkHeight + strokeWidth);
    if (lineIndex < lines.length - 1) time += 0.16 / settings.speed;
  }

  return {
    width: Math.ceil(width),
    height: Math.ceil(height),
    strokes,
    duration: strokes.at(-1)?.end ?? 0,
    text: normalized.join(''),
    unsupported: [...unsupported],
    settings,
    scale: base.appearance.scale,
    ...(fontIds.size ? { fontIds: [...fontIds] } : {}),
    ...(gradients.size ? { inkGradients: [...gradients.values()] } : {}),
  };
}

/** Preview and exported SVG use the same self-contained SMIL markup. */
export function renderScene(scene: Scene): SVGSVGElement {
  const document = new DOMParser().parseFromString(exportSvg(scene, 'animated'), 'image/svg+xml');
  const root = document.documentElement;
  if (root.localName !== 'svg' || document.querySelector('parsererror')) throw new Error('Could not create SVG');
  return window.document.importNode(root, true) as unknown as SVGSVGElement;
}

/** Thin transport around the SVG timeline; the UI can poll its getters. */
export class Player {
  private playing = false;
  private frame = 0;
  private readonly timeline: ReturnType<typeof getTimeline>;

  constructor(private readonly svg: SVGSVGElement, private readonly scene: Scene) {
    this.timeline = getTimeline(scene);
    this.svg.pauseAnimations();
    this.svg.setCurrentTime(0);
  }

  get currentTime(): number {
    const time = this.svg.getCurrentTime();
    const { cycle, duration } = this.timeline;
    const position = cycle > 0 && this.scene.settings.loop ? time % cycle : time;
    // Browser SVG clocks use single-precision values. Treat their final tiny
    // rounding difference as completion so play can reliably start again.
    return position >= duration - 0.0001 ? duration : position;
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  play(): void {
    if (this.timeline.duration === 0 || this.playing) return;
    if (!this.scene.settings.loop && this.currentTime >= this.timeline.duration) this.svg.setCurrentTime(0);
    this.playing = true;
    this.svg.unpauseAnimations();
    this.watchEnd();
  }

  pause(): void {
    this.playing = false;
    this.svg.pauseAnimations();
    cancelAnimationFrame(this.frame);
  }

  restart(): void {
    this.pause();
    this.svg.setCurrentTime(0);
    this.play();
  }

  seek(seconds: number): void {
    this.svg.setCurrentTime(finiteClamp(seconds, 0, this.timeline.duration, 0));
    if (!this.scene.settings.loop && this.currentTime >= this.timeline.duration) this.pause();
  }

  destroy(): void {
    this.pause();
  }

  private watchEnd = (): void => {
    if (!this.playing) return;
    if (!this.scene.settings.loop && this.svg.getCurrentTime() >= this.timeline.duration) {
      this.svg.setCurrentTime(this.timeline.duration);
      this.pause();
      return;
    }
    this.frame = requestAnimationFrame(this.watchEnd);
  };
}
