import type { LinearGradient } from './types';

export function normalizeGradient(value: unknown): LinearGradient | undefined {
  if (!value || typeof value !== 'object') return;
  const { from, to, angle } = value as Partial<LinearGradient>;
  const hex = /^#(?:[a-f0-9]{3}|[a-f0-9]{6})$/i;
  if (typeof from !== 'string' || typeof to !== 'string' || !hex.test(from) || !hex.test(to)
    || typeof angle !== 'number' || !Number.isFinite(angle)) return;
  const expand = (color: string) => (color.length === 4 ? color.replace(/[a-f0-9]/gi, '$&$&') : color).toLowerCase();
  return { from: expand(from), to: expand(to), angle: (angle % 360 + 360) % 360 };
}

export function isImageDataUrl(value: unknown): value is string {
  return typeof value === 'string'
    && /^data:image\/(?:png|jpeg|webp|gif|avif|bmp);base64,[a-z\d+/]+={0,2}$/i.test(value);
}
