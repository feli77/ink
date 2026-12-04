import './style.css';
import { createScene, loadFont, Player, renderScene } from './engine';
import { downloadExport, getSceneDescription, getVideoMimeType } from './export';
import type { ExportMode } from './export';
import { fonts } from './fonts';
import { alignParagraphs, formatRange, paragraphRange, stylesInRange, updateFormatting } from './formatting';
import type { TextRange } from './formatting';
import { getSelectChevron, icons } from './icons';
import { getLocale, getPreferredLocale, locales, setLocale, t } from './i18n';
import { normalizeGradient } from './paint';
import { bindPaletteHold } from './palette';
import { readBackgroundImage, readStorage, saveBackgroundImage } from './storage';
import { getTimeline } from './timeline';
import { animateThemeChange } from './theme';
import { alignmentOptions, colorKeys, colorSettings, gradientTargets, numericKeys, numericSettings, workspaceMarkup } from './workspace';
import type { ColorSetting, GradientTarget, NumericSetting } from './workspace';
import type { MessageKey } from './i18n';
import type { FontData, InlineStyle, LinearGradient, RenderSettings, Scene, TextFormatting } from './types';

setLocale(getPreferredLocale(), false);
const themeStorageKey = 'ink.theme.v1';
const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');
let preferredTheme: 'light' | 'dark' | undefined;
try {
  const saved = readStorage(themeStorageKey, 'inkmotion.theme.v1');
  if (saved === 'light' || saved === 'dark') preferredTheme = saved;
} catch { /* Follow the system theme when storage is unavailable. */ }

const inlineNumericKeys = ['fontSize', 'strokeWidth', 'speed'] as const;
type InlineNumber = typeof inlineNumericKeys[number];

function normalizeNumericValue(key: NumericSetting, value: number): number {
  const { min, max, step } = numericSettings[key];
  const clamped = Math.min(max, Math.max(min, value));
  return Number((min + Math.round((clamped - min) / step) * step).toFixed(2));
}

document.querySelector<HTMLDivElement>('#app')!.innerHTML = workspaceMarkup();

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const themeToggle = $<HTMLButtonElement>('theme-toggle');

const settingsTabs = [...$('settings-tabs').querySelectorAll<HTMLButtonElement>('[role="tab"]')];
settingsTabs.forEach((tab, index) => {
  tab.addEventListener('click', () => {
    for (const candidate of settingsTabs) {
      const active = candidate === tab;
      candidate.setAttribute('aria-selected', String(active));
      candidate.tabIndex = active ? 0 : -1;
      $(candidate.getAttribute('aria-controls')!).hidden = !active;
    }
  });
  tab.addEventListener('keydown', event => {
    let next: number;
    switch (event.key) {
      case 'ArrowLeft': next = (index + settingsTabs.length - 1) % settingsTabs.length; break;
      case 'ArrowRight': next = (index + 1) % settingsTabs.length; break;
      case 'Home': next = 0; break;
      case 'End': next = settingsTabs.length - 1; break;
      default: return;
    }
    event.preventDefault();
    settingsTabs[next].click();
    settingsTabs[next].focus();
  });
});

function updateTheme(): void {
  const theme = preferredTheme ?? (systemTheme.matches ? 'dark' : 'light');
  document.documentElement.dataset.theme = theme;
  themeToggle.innerHTML = theme === 'dark' ? icons.sun : icons.moon;
  const label = t(theme === 'dark' ? 'theme.light' : 'theme.dark');
  themeToggle.setAttribute('aria-label', label);
  themeToggle.title = label;
  const style = getComputedStyle(document.documentElement);
  document.documentElement.style.setProperty('--select-chevron', getSelectChevron(style.getPropertyValue('--muted').trim()));
  document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute('content', style.getPropertyValue('--background').trim());
}

themeToggle.addEventListener('click', () => {
  preferredTheme = (preferredTheme ?? document.documentElement.dataset.theme) === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem(themeStorageKey, preferredTheme); } catch { /* Theme switching still works without storage. */ }
  animateThemeChange(updateTheme);
});
systemTheme.addEventListener('change', () => {
  if (!preferredTheme) updateTheme();
});

const textInput = $<HTMLTextAreaElement>('text');
const fontInput = $<HTMLSelectElement>('font');
const alignmentButtons = Array.from($('alignment').querySelectorAll<HTMLButtonElement>('button'));
const drawing = $('drawing');
const paper = $('paper');
const empty = $('empty');
const warning = $('warning');
const replayButton = $<HTMLButtonElement>('replay');
const playButton = $<HTMLButtonElement>('play-toggle');
const seek = $<HTMLInputElement>('seek');
const exportButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.export-controls button'));
const videoSupported = Boolean(getVideoMimeType());
if (!videoSupported) $('export-video').setAttribute('data-i18n-title', 'export.videoUnsupported');
const colorControls = colorKeys.map(key => {
  const storageKey = key === 'color' ? 'ink.palette.v1' : 'ink.background-palette.v1';
  const legacyKey = key === 'color' ? 'inkmotion.palette.v1' : 'inkmotion.background-palette.v1';
  let palette = key === 'color' ? ['#a8e6cf', '#dcedc1', '#ffd3b6', '#ffaaa5', '#ff677d'] : ['#000000', '#ffffff'];
  try {
    const saved: unknown = JSON.parse(readStorage(storageKey, legacyKey) ?? 'null');
    if (Array.isArray(saved)) {
      palette = [...new Set(saved.filter((color): color is string => typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color)).map(color => color.toLowerCase()))];
    }
  } catch { /* Keep the default palette when storage is unavailable or malformed. */ }
  return {
    key, storageKey, palette,
    input: $<HTMLInputElement>(key),
    valueInput: $<HTMLInputElement>(`${key}-value`),
    swatches: $(`${colorSettings[key].paletteId}-swatches`),
    hexEdited: false,
    cancelHold: () => {},
  };
});
type ColorControl = typeof colorControls[number];
const defaults: RenderSettings = {
  fontId: 'satisfy', fontSize: 56, strokeWidth: 1.8, speed: 1, color: '#171717',
  lineHeight: 1.65, alignment: 'left', background: 'transparent', loop: false, width: 720, padding: 32,
  erase: false, eraseSpeed: 1, holdDuration: 1, blankDuration: 1,
};
let settings = { ...defaults };
let text = 'Make something\nworth remembering.';
let formatting: TextFormatting = { runs: [], paragraphs: [] };
let selection: TextRange | undefined;
let editingSelection = false;
let beforeEdit: TextRange | undefined;
const storageKey = 'ink.draft.v1';
const defaultGradient = { from: '#6455db', to: '#dc679f', angle: 90 };

try {
  const draft = JSON.parse(readStorage(storageKey, 'inkmotion.draft.v1') ?? 'null');
  if (draft) {
    if (typeof draft.text === 'string') text = draft.text;
    const saved = draft.settings ?? {};
    for (const key of numericKeys) {
      if (typeof saved[key] === 'number' && Number.isFinite(saved[key])) settings[key] = normalizeNumericValue(key, saved[key]);
    }
    if (/^#[0-9a-f]{6}$/i.test(saved.color)) settings.color = saved.color.toLowerCase();
    if (['left', 'center', 'right'].includes(saved.alignment)) settings.alignment = saved.alignment;
    if (saved.background === 'transparent' || /^#[0-9a-f]{6}$/i.test(saved.background)) settings.background = saved.background.toLowerCase();
    if (typeof saved.loop === 'boolean') settings.loop = saved.loop;
    if (typeof saved.erase === 'boolean') settings.erase = saved.erase;
    if (fonts.some(font => font.id === saved.fontId)) settings.fontId = saved.fontId;
    settings.inkGradient = normalizeGradient(saved.inkGradient);
    settings.backgroundGradient = normalizeGradient(saved.backgroundGradient);
    formatting = restoreFormatting(draft.formatting, text.length);
  }
} catch { /* A private or unavailable storage area should not affect editing. */ }

if (settings.erase) settings.loop = true;
textInput.value = text;
fontInput.value = settings.fontId;
$<HTMLInputElement>('loop').checked = settings.loop;
$<HTMLInputElement>('erase').checked = settings.erase === true;

function normalizeHexColor(value: string): string | undefined {
  const hex = value.trim().replace(/^#/, '');
  if (!/^(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex)) return;
  return `#${hex.length === 3 ? hex.replace(/./g, '$&$&') : hex}`.toLowerCase();
}

function restoreFormatting(value: Partial<TextFormatting> | undefined, length: number): TextFormatting {
  const result: TextFormatting = { runs: [], paragraphs: [] };
  if (Array.isArray(value?.runs)) {
    for (const { start, end, style } of value.runs) {
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < (result.runs.at(-1)?.end ?? 0)
          || start >= end || end > length || !style) continue;
      const restored: InlineStyle = {};
      for (const key of inlineNumericKeys) {
        const number = style[key];
        if (typeof number === 'number' && Number.isFinite(number)) restored[key] = normalizeNumericValue(key, number);
      }
      if (fonts.some(font => font.id === style.fontId)) restored.fontId = style.fontId;
      if (typeof style.color === 'string') restored.color = normalizeHexColor(style.color);
      if (style.inkGradient === null) restored.inkGradient = null;
      else if (style.inkGradient) restored.inkGradient = normalizeGradient(style.inkGradient);
      if (Object.keys(restored).length) result.runs.push({ start, end, style: restored });
    }
  }
  if (Array.isArray(value?.paragraphs)) {
    const limit = text.split('\n').length;
    result.paragraphs = value.paragraphs.filter(paragraph =>
      Number.isInteger(paragraph?.index) && paragraph.index >= 0 && paragraph.index < limit
      && alignmentOptions.some(option => option.value === paragraph.alignment));
  }
  return result;
}

function activeRange(): TextRange | undefined {
  return editingSelection ? selection : undefined;
}

function inlineValue<K extends keyof InlineStyle>(key: K): { value: RenderSettings[K]; mixed: boolean } {
  const range = activeRange();
  if (!range) return { value: settings[key], mixed: false };
  const values = stylesInRange(formatting.runs, range).map(({ style }) => {
    const override = style[key];
    return override === undefined ? settings[key] : override;
  });
  const value = values[0];
  return { value, mixed: values.some(item => JSON.stringify(item ?? null) !== JSON.stringify(value ?? null)) };
}

function setInline(patch: InlineStyle): void {
  const range = activeRange();
  if (range) formatting.runs = formatRange(formatting.runs, range, patch);
  else Object.assign(settings, patch);
}

function currentAlignment(): RenderSettings['alignment'] | undefined {
  const range = activeRange();
  if (!range) return settings.alignment;
  const paragraphs = paragraphRange(text, range);
  const override = new Map(formatting.paragraphs.map(({ index, alignment }) => [index, alignment]));
  const first = override.get(paragraphs.start) ?? settings.alignment;
  for (let index = paragraphs.start + 1; index < paragraphs.end; index++) {
    if ((override.get(index) ?? settings.alignment) !== first) return;
  }
  return first;
}

function renderTextMarks(): void {
  const marks = $('text-marks');
  const edges = new Set([0, text.length]);
  for (const run of formatting.runs) {
    edges.add(run.start);
    edges.add(run.end);
  }
  const range = activeRange();
  if (range) {
    edges.add(range.start);
    edges.add(range.end);
  }
  const boundaries = [...edges].sort((a, b) => a - b);
  const fragment = document.createDocumentFragment();
  let runIndex = 0;
  for (let index = 1; index < boundaries.length; index++) {
    const start = boundaries[index - 1];
    const end = boundaries[index];
    while (formatting.runs[runIndex]?.end <= start) runIndex++;
    const run = formatting.runs[runIndex];
    const formatted = run?.start <= start;
    const selected = range && range.start <= start && range.end >= end;
    const value = text.slice(start, end);
    if (formatted || selected) {
      const mark = document.createElement('span');
      mark.classList.toggle('formatted', formatted);
      mark.classList.toggle('selected', Boolean(selected));
      if (formatted && run.style.color) mark.style.setProperty('--mark-color', run.style.color);
      mark.textContent = value;
      fragment.append(mark);
    } else fragment.append(value);
  }
  // Preserve the final blank line and the native editor's scrollbar gutter.
  fragment.append('\u200b');
  marks.replaceChildren(fragment);
  marks.style.width = `${textInput.clientWidth}px`;
  marks.scrollTop = textInput.scrollTop;
}

function updateSelection(): void {
  if (document.activeElement !== textInput) return;
  const start = textInput.selectionStart;
  const end = textInput.selectionEnd;
  if ((start === end && !selection) || (selection?.start === start && selection.end === end)) return;
  selection = start < end ? { start, end } : undefined;
  editingSelection = Boolean(selection);
  updateLabels();
}
function swatchMarkup(control: ColorControl, color: string): string {
  const pressed = selectedSolidColor(control.key) === color;
  if (color === 'transparent') {
    return `<button type="button" class="swatch swatch-transparent" data-color="transparent" aria-label="${t('settings.transparent')}" title="${t('settings.transparent')}" aria-pressed="${pressed}"></button>`;
  }
  const [red, green, blue] = [1, 3, 5].map(index => parseInt(color.slice(index, index + 2), 16));
  const ink = red * .299 + green * .587 + blue * .114 > 150 ? '#171717' : '#ffffff';
  return `<button type="button" class="swatch" data-color="${color}" style="--swatch:${color};--swatch-ink:${ink}" aria-label="${t(colorSettings[control.key].label)} ${color}" title="${t('settings.holdToDelete')}" aria-pressed="${pressed}">
    <span class="swatch-delete" aria-hidden="true">${icons.close}<svg class="swatch-ring" viewBox="0 0 28 28"><circle class="swatch-progress" cx="14" cy="14" r="11" pathLength="1" /></svg></span>
  </button>`;
}

function renderPalette(): void {
  for (const control of colorControls) {
    control.cancelHold();
    const colors = control.key === 'background' ? ['transparent', ...control.palette] : control.palette;
    control.swatches.innerHTML = colors.map(color => swatchMarkup(control, color)).join('');
  }
}

function persistPalette(control: ColorControl): void {
  try { localStorage.setItem(control.storageKey, JSON.stringify(control.palette)); } catch { /* Editing still works without storage. */ }
}

function savePaletteColor(control: ColorControl, color: string): void {
  if (color === 'transparent' || control.palette.includes(color)) return;
  control.palette.push(color);
  persistPalette(control);
  control.swatches.insertAdjacentHTML('beforeend', swatchMarkup(control, color));
}

function updateLabels(): void {
  $<HTMLInputElement>('loop').checked = settings.loop;
  $<HTMLInputElement>('loop').disabled = settings.erase === true;
  $<HTMLFieldSetElement>('erase-settings').disabled = !settings.erase;
  $('count').textContent = t('text.count', { count: Array.from(text).length });
  const range = activeRange();
  const selectedText = selection ? text.slice(selection.start, selection.end) : '';
  const selectedLabel = t('studio.selection', { count: Array.from(selectedText).length });
  $('selection-note').textContent = selection ? selectedLabel : t('studio.selectText');
  $('format-scope').textContent = range ? selectedLabel : t('studio.defaults');
  $('format-scope').parentElement!.classList.toggle('is-selection', Boolean(range));
  $('change-scope').hidden = !selection;
  $('change-scope').textContent = t(range ? 'studio.editDefaults' : 'studio.editSelection');
  const paragraphSelection = range && paragraphRange(text, range);
  $('clear-formatting').hidden = !range || !paragraphSelection || !(
    formatting.runs.some(run => run.start < range.end && run.end > range.start)
    || formatting.paragraphs.some(paragraph => paragraph.index >= paragraphSelection.start && paragraph.index < paragraphSelection.end)
  );
  renderTextMarks();

  const { value: fontId, mixed: mixedFont } = inlineValue('fontId');
  fontInput.querySelector('[data-mixed]')?.remove();
  if (mixedFont) {
    const option = new Option(t('studio.mixed'), '');
    option.dataset.mixed = '';
    option.disabled = true;
    fontInput.prepend(option);
  }
  fontInput.value = mixedFont ? '' : fontId;

  const alignment = currentAlignment();
  for (const button of alignmentButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.alignment === alignment));
  }
  for (const control of colorControls) {
    const { value, mixed } = currentColor(control.key);
    const selected = selectedSolidColor(control.key);
    control.input.value = value === 'transparent' ? '#ffffff' : value;
    control.valueInput.placeholder = mixed ? t('studio.mixed') : '';
    if (document.activeElement !== control.valueInput) control.valueInput.value = formatHex(value, mixed);
    control.swatches.querySelectorAll<HTMLButtonElement>('.swatch').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.color === selected));
    });
  }
  for (const key of numericKeys) {
    const input = $<HTMLInputElement>(key);
    const valueInput = $<HTMLInputElement>(`${key}-value`);
    const { value, mixed } = currentNumeric(key);
    valueInput.placeholder = mixed ? '—' : '';
    if (document.activeElement !== valueInput) valueInput.value = mixed ? '' : String(value);
    if (input) {
      input.value = String(value);
      input.style.setProperty('--fill', `${(Number(input.value) - Number(input.min)) / (Number(input.max) - Number(input.min)) * 100}%`);
    }
  }
  for (const target of gradientTargets) {
    const { value, mixed } = currentGradient(target);
    const toggle = $<HTMLInputElement>(`${target}-gradient-toggle`);
    toggle.checked = Boolean(value) && !mixed;
    toggle.indeterminate = mixed;
    $<HTMLFieldSetElement>(`${target}-gradient-fields`).disabled = !toggle.checked;
    const { from, to, angle } = value ?? defaultGradient;
    const preview = $(`${target}-gradient-preview`);
    preview.hidden = !toggle.checked;
    preview.style.backgroundImage = `linear-gradient(${angle}deg, ${from}, ${to})`;
    $<HTMLInputElement>(`${target}-gradient-from`).value = from;
    $<HTMLInputElement>(`${target}-gradient-to`).value = to;
    const angleInput = $<HTMLInputElement>(`${target}-gradient-angle`);
    if (document.activeElement !== angleInput) angleInput.value = String(angle);
  }
}

function formatHex(value: string, mixed: boolean): string {
  return mixed ? '' : value === 'transparent' ? t('settings.transparent') : value.toUpperCase();
}

function currentColor(key: ColorSetting): { value: string; mixed: boolean } {
  return key === 'color' ? inlineValue('color') : { value: settings.background, mixed: false };
}

function currentGradient(target: GradientTarget): { value?: LinearGradient | null; mixed: boolean } {
  return target === 'ink' ? inlineValue('inkGradient') : { value: settings.backgroundGradient, mixed: false };
}

function selectedSolidColor(key: ColorSetting): string | undefined {
  const color = currentColor(key);
  const gradient = currentGradient(key === 'color' ? 'ink' : 'background');
  return color.mixed || gradient.mixed || gradient.value ? undefined : color.value;
}

function currentNumeric(key: NumericSetting): { value: number; mixed: boolean } {
  return inlineNumericKeys.includes(key as InlineNumber) ? inlineValue(key as InlineNumber) : { value: settings[key]!, mixed: false };
}

function persist(): void {
  const { backgroundImage, ...draftSettings } = settings;
  try { localStorage.setItem(storageKey, JSON.stringify({ text, settings: draftSettings, formatting })); } catch { /* Nonessential. */ }
}

const loadedFonts = new Map<string, FontData>();
let scene: Scene | undefined;
let player: Player | undefined;
let renderTimer = 0;
let renderPending = true;
let exporting = false;
let renderRevision = 0;
let playbackFrame = 0;
let playLabel: MessageKey | undefined;
let backgroundStatus: MessageKey | undefined;
let imageRevision = 0;
let imageLoading = true;
let imageWrite = Promise.resolve();
let statusMessage: MessageKey | undefined = 'preview.loading';
let emptyMessage: MessageKey = 'preview.loading';
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function showWarning(message = ''): void {
  warning.hidden = !message;
  warning.textContent = message;
}

function updateExportButtons(): void {
  for (const button of exportButtons) {
    button.disabled = renderPending || imageLoading || exporting || !scene?.strokes.length || Boolean(scene?.unsupported.length)
      || (button.dataset.format === 'video' && !videoSupported);
  }
}

function refreshMessages(): void {
  $('status').textContent = statusMessage ? t(statusMessage) : '';
  $('empty-message').textContent = t(emptyMessage);
  showWarning(scene?.unsupported.length ? t('preview.unsupported', { chars: scene.unsupported.join(' ') }) : '');
  const backgroundMessage = $('background-message');
  backgroundMessage.hidden = !backgroundStatus;
  backgroundMessage.textContent = backgroundStatus ? t(backgroundStatus) : '';
  $('canvas-size').textContent = scene ? t('studio.canvasSize', { width: scene.width, height: scene.height }) : '';
}

function localizeInterface(): void {
  updateTheme();
  for (const attribute of ['textContent', 'aria-label', 'placeholder', 'title']) {
    const marker = attribute === 'textContent' ? 'data-i18n' : `data-i18n-${attribute}`;
    document.querySelectorAll<HTMLElement>(`[${marker}]`).forEach(element => {
      const message = t(element.getAttribute(marker) as MessageKey);
      if (attribute === 'textContent') element.textContent = message;
      else element.setAttribute(attribute, message);
    });
  }
  document.querySelectorAll<HTMLButtonElement>('[data-locale]').forEach(button => {
    button.setAttribute('aria-checked', String(button.dataset.locale === getLocale()));
  });
  renderPalette();
  // Update the accessible SVG description without restarting the current animation.
  const description = drawing.querySelector('desc');
  if (description && scene) description.textContent = getSceneDescription(scene, 'animated');
  updateLabels();
  refreshMessages();
  playLabel = undefined;
  syncPlayback();
}

const languageToggle = $<HTMLButtonElement>('language-toggle');
const languageMenu = $('language-menu');
const languageButtons = Array.from(languageMenu.querySelectorAll<HTMLButtonElement>('[data-locale]'));

function toggleLanguageMenu(open: boolean, index = languageButtons.findIndex(button => button.dataset.locale === getLocale())): void {
  languageMenu.hidden = !open;
  languageToggle.setAttribute('aria-expanded', String(open));
  if (open) languageButtons[index]?.focus();
}

languageToggle.addEventListener('click', () => toggleLanguageMenu(languageToggle.getAttribute('aria-expanded') !== 'true'));
languageToggle.addEventListener('keydown', event => {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    toggleLanguageMenu(true, event.key === 'ArrowDown' ? 0 : languageButtons.length - 1);
  }
});
languageMenu.addEventListener('keydown', event => {
  const index = languageButtons.indexOf(document.activeElement as HTMLButtonElement);
  let next: number | undefined;
  if (event.key === 'ArrowDown') next = (index + 1) % languageButtons.length;
  if (event.key === 'ArrowUp') next = (index - 1 + languageButtons.length) % languageButtons.length;
  if (event.key === 'Home') next = 0;
  if (event.key === 'End') next = languageButtons.length - 1;
  if (next !== undefined) {
    event.preventDefault();
    languageButtons[next].focus();
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    toggleLanguageMenu(false);
    languageToggle.focus();
  }
  if (event.key === 'Tab') {
    toggleLanguageMenu(false);
    // Continue the normal tab order from the trigger rather than a hidden menu item.
    languageToggle.focus();
  }
});
languageButtons.forEach((button, index) => button.addEventListener('click', () => {
  setLocale(locales[index].code);
  localizeInterface();
  toggleLanguageMenu(false);
  languageToggle.focus();
}));
document.addEventListener('pointerdown', event => {
  if (!(event.target as Element).closest('.language-switcher')) toggleLanguageMenu(false);
});
document.querySelector('.language-switcher')!.addEventListener('focusout', event => {
  const next = (event as FocusEvent).relatedTarget as Node | null;
  if (!next || !document.querySelector('.language-switcher')!.contains(next)) toggleLanguageMenu(false);
});

function formatTime(seconds: number): string {
  const tenths = Math.floor(seconds * 10);
  return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, '0')}.${tenths % 10}`;
}

function syncPlayback(): void {
  const time = player?.currentTime ?? 0;
  const duration = Number(seek.max);
  const label = player?.isPlaying ? 'studio.pause' : 'studio.play';
  if (label !== playLabel) {
    playLabel = label;
    playButton.innerHTML = label === 'studio.pause' ? icons.pause : icons.play;
    playButton.setAttribute('aria-label', t(label));
    playButton.title = t(label);
  }
  seek.value = String(time);
  seek.style.setProperty('--fill', `${duration ? time / duration * 100 : 0}%`);
  $('timecode').textContent = `${formatTime(time)} / ${formatTime(duration)}`;
  cancelAnimationFrame(playbackFrame);
  if (player?.isPlaying) playbackFrame = requestAnimationFrame(syncPlayback);
}

function updatePlaybackControls(): void {
  const disabled = renderPending || !player;
  replayButton.disabled = disabled;
  playButton.disabled = disabled;
  seek.disabled = disabled;
}

async function render(revision: number): Promise<void> {
  const requestedFonts = new Set([settings.fontId, ...formatting.runs.flatMap(run => run.style.fontId ? [run.style.fontId] : [])]);
  if ([...requestedFonts].some(id => !loadedFonts.has(id))) {
    statusMessage = 'preview.loading';
    refreshMessages();
    try {
      await Promise.all([...requestedFonts].map(async id => {
        if (loadedFonts.has(id)) return;
        const entry = fonts.find(font => font.id === id)!;
        loadedFonts.set(id, await loadFont(entry.url));
      }));
    } catch {
      if (revision !== renderRevision) return;
      statusMessage = emptyMessage = 'preview.failed';
      empty.hidden = false;
      $<HTMLButtonElement>('retry').hidden = false;
      refreshMessages();
      return;
    }
  }
  if (revision !== renderRevision) return;
  player?.destroy();
  player = undefined;
  scene = createScene(loadedFonts.get(settings.fontId)!, text, { ...settings }, formatting, id => loadedFonts.get(id));
  const canPlay = scene.strokes.length > 0;
  const hasBackground = settings.background !== 'transparent' || Boolean(settings.backgroundGradient || settings.backgroundImage);
  drawing.replaceChildren();
  paper.classList.toggle('checkered', settings.background === 'transparent' && !settings.backgroundGradient);
  if (canPlay || hasBackground) {
    const svg = renderScene(scene);
    drawing.append(svg);
    if (canPlay) player = new Player(svg, scene);
  }
  seek.max = String(getTimeline(scene).duration);
  if (player) {
    if (reducedMotion.matches) {
      player.pause();
      player.seek(scene.duration);
    } else player.play();
  }
  empty.hidden = canPlay;
  $<HTMLButtonElement>('retry').hidden = true;
  emptyMessage = 'preview.empty';
  statusMessage = undefined;
  renderPending = false;
  refreshMessages();
  updateExportButtons();
  updatePlaybackControls();
  syncPlayback();
}

function scheduleRender(delay = 120): void {
  clearTimeout(renderTimer);
  const revision = ++renderRevision;
  renderPending = true;
  updateLabels();
  // Wait for the updated preview before exporting or replaying.
  updateExportButtons();
  updatePlaybackControls();
  persist();
  renderTimer = window.setTimeout(() => void render(revision), delay);
}

textInput.addEventListener('beforeinput', () => {
  beforeEdit = { start: textInput.selectionStart, end: textInput.selectionEnd };
});
textInput.addEventListener('input', event => {
  if (!(event as InputEvent).isComposing) updateEditorText();
});
textInput.addEventListener('compositionend', updateEditorText);
function updateEditorText(): void {
  const next = textInput.value;
  if (next === text) return;
  formatting = updateFormatting(formatting, text, next, beforeEdit, textInput.selectionStart);
  beforeEdit = undefined;
  text = next;
  selection = undefined;
  editingSelection = false;
  scheduleRender(250);
}
document.addEventListener('selectionchange', updateSelection);
textInput.addEventListener('select', updateSelection);
textInput.addEventListener('blur', renderTextMarks);
textInput.addEventListener('scroll', () => { $('text-marks').scrollTop = textInput.scrollTop; });
new ResizeObserver(renderTextMarks).observe(textInput);
$('change-scope').addEventListener('click', () => {
  editingSelection = !editingSelection;
  updateLabels();
});
$('clear-formatting').addEventListener('click', () => {
  const range = activeRange();
  if (!range) return;
  formatting.runs = formatRange(formatting.runs, range);
  formatting.paragraphs = alignParagraphs(formatting.paragraphs, paragraphRange(text, range));
  textInput.focus();
  textInput.setSelectionRange(range.start, range.end);
  scheduleRender(0);
});

for (const key of numericKeys) {
  const setNumeric = (value: number) => {
    if (inlineNumericKeys.includes(key as InlineNumber)) setInline({ [key]: value });
    else settings[key] = value;
    scheduleRender();
  };
  $<HTMLInputElement>(key)?.addEventListener('input', event => {
    setNumeric(Number((event.target as HTMLInputElement).value));
  });
  const valueInput = $<HTMLInputElement>(`${key}-value`);
  let edited = false;
  const updateNumericValue = (commit = false): void => {
    const value = valueInput.valueAsNumber;
    const current = currentNumeric(key);
    if (edited && Number.isFinite(value) && (commit || valueInput.validity.valid)) {
      const normalized = normalizeNumericValue(key, value);
      if (current.mixed || normalized !== current.value) setNumeric(normalized);
    }
    if (commit) {
      const resolved = currentNumeric(key);
      valueInput.value = resolved.mixed ? '' : String(resolved.value);
      edited = false;
    }
  };
  valueInput.addEventListener('input', () => {
    edited = true;
    updateNumericValue();
  });
  valueInput.addEventListener('blur', () => updateNumericValue(true));
  valueInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      updateNumericValue(true);
    } else if (event.key === 'Escape') {
      edited = false;
      updateNumericValue(true);
    }
  });
}
for (const control of colorControls) {
  const { key, input, valueInput, swatches } = control;
  const displayValue = () => {
    const { value, mixed } = currentColor(key);
    return formatHex(value, mixed);
  };
  const setColor = (color: string, delay?: number) => {
    const current = currentColor(key);
    const gradient = currentGradient(key === 'color' ? 'ink' : 'background');
    if (!current.mixed && current.value === color && !gradient.mixed && !gradient.value) return;
    if (key === 'color') setInline({ color, inkGradient: null });
    else {
      settings.background = color;
      settings.backgroundGradient = undefined;
    }
    scheduleRender(delay);
  };
  input.addEventListener('input', () => setColor(input.value));
  input.addEventListener('change', () => {
    setColor(input.value);
    savePaletteColor(control, input.value);
  });
  function updateHexColor(commit = false): void {
    const value = valueInput.value.trim();
    const color = key === 'background' && (value.toLowerCase() === 'transparent' || value === t('settings.transparent')) ? 'transparent' : normalizeHexColor(value);
    if (color && control.hexEdited && (commit || /^#?[0-9a-f]{6}$/i.test(value))) setColor(color);
    if (commit) {
      valueInput.value = displayValue();
      if (color && control.hexEdited) savePaletteColor(control, color);
      control.hexEdited = false;
    }
  }
  valueInput.addEventListener('input', () => {
    control.hexEdited = true;
    updateHexColor();
  });
  valueInput.addEventListener('blur', () => updateHexColor(true));
  valueInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      updateHexColor(true);
    } else if (event.key === 'Escape') {
      valueInput.value = displayValue();
      control.hexEdited = false;
    }
  });
  control.cancelHold = bindPaletteHold(swatches, color => {
    const index = control.palette.indexOf(color);
    if (index < 0) return;
    const focused = swatches.contains(document.activeElement);
    control.palette.splice(index, 1);
    persistPalette(control);
    const button = swatches.querySelector<HTMLButtonElement>(`[data-color="${color}"]`);
    const next = button?.nextElementSibling ?? button?.previousElementSibling;
    button?.remove();
    if (focused) ((next as HTMLButtonElement | null) ?? input).focus();
  });
  swatches.addEventListener('click', event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button');
    if (button?.dataset.color) setColor(button.dataset.color, 0);
  });
}
for (const button of alignmentButtons) {
  button.addEventListener('click', () => {
    const alignment = button.dataset.alignment as RenderSettings['alignment'];
    const range = activeRange();
    if (range) formatting.paragraphs = alignParagraphs(formatting.paragraphs, paragraphRange(text, range), alignment);
    else settings.alignment = alignment;
    scheduleRender(0);
  });
}

for (const target of gradientTargets) {
  const toggle = $<HTMLInputElement>(`${target}-gradient-toggle`);
  const from = $<HTMLInputElement>(`${target}-gradient-from`);
  const to = $<HTMLInputElement>(`${target}-gradient-to`);
  const angle = $<HTMLInputElement>(`${target}-gradient-angle`);
  const apply = (gradient?: LinearGradient) => {
    if (target === 'ink') setInline({ inkGradient: gradient ?? null });
    else settings.backgroundGradient = gradient;
    scheduleRender();
  };
  toggle.addEventListener('change', () => apply(toggle.checked ? normalizeGradient({
    from: from.value, to: to.value, angle: angle.valueAsNumber,
  }) ?? defaultGradient : undefined));
  for (const control of [from, to, angle]) {
    control.addEventListener('input', () => {
      const gradient = normalizeGradient({
        from: from.value, to: to.value, angle: angle.valueAsNumber,
      });
      if (gradient) apply(gradient);
    });
  }
  angle.addEventListener('blur', () => { angle.value = String(currentGradient(target).value?.angle ?? defaultGradient.angle); });
}

const backgroundInput = $<HTMLInputElement>('background-image');
const removeBackgroundButton = $<HTMLButtonElement>('remove-background');

function imageDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function imageBlob(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
    return await new Promise((resolve, reject) => {
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Image encoding failed')), 'image/png');
    });
  } finally {
    bitmap.close();
  }
}

function setBackgroundImage(name: string, url?: string): void {
  settings.backgroundImage = url;
  const filename = $('background-filename');
  filename.hidden = !name;
  filename.textContent = name;
  filename.title = name;
  removeBackgroundButton.hidden = !url;
  backgroundStatus = undefined;
  scheduleRender(0);
  refreshMessages();
}

function persistImage(revision: number, image?: { name: string; blob: Blob }): void {
  imageWrite = imageWrite.then(() => saveBackgroundImage(image)).catch(() => {
    if (revision === imageRevision) {
      backgroundStatus = 'studio.imageStorageFailed';
      refreshMessages();
    }
  });
}

$('upload-background').addEventListener('click', () => backgroundInput.click());
backgroundInput.addEventListener('change', async () => {
  const file = backgroundInput.files?.[0];
  backgroundInput.value = '';
  if (!file) return;
  const revision = ++imageRevision;
  imageLoading = true;
  updateExportButtons();
  $('upload-background').setAttribute('aria-busy', 'true');
  try {
    const blob = await imageBlob(file);
    const url = await imageDataUrl(blob);
    if (revision !== imageRevision) return;
    setBackgroundImage(file.name, url);
    persistImage(revision, { name: file.name, blob });
  } catch {
    if (revision !== imageRevision) return;
    backgroundStatus = 'studio.imageFailed';
    refreshMessages();
  } finally {
    if (revision === imageRevision) {
      imageLoading = false;
      $('upload-background').removeAttribute('aria-busy');
      updateExportButtons();
    }
  }
});
removeBackgroundButton.addEventListener('click', () => {
  imageLoading = false;
  $('upload-background').removeAttribute('aria-busy');
  setBackgroundImage('');
  persistImage(++imageRevision);
  $('upload-background').focus();
});

$<HTMLInputElement>('loop').addEventListener('change', event => {
  settings.loop = (event.target as HTMLInputElement).checked;
  scheduleRender(0);
});
$<HTMLInputElement>('erase').addEventListener('change', event => {
  settings.erase = (event.target as HTMLInputElement).checked;
  if (settings.erase) settings.loop = true;
  scheduleRender(0);
});
fontInput.addEventListener('change', () => {
  setInline({ fontId: fontInput.value });
  scheduleRender(0);
});
$<HTMLButtonElement>('retry').addEventListener('click', () => scheduleRender(0));
replayButton.addEventListener('click', () => {
  player?.restart();
  syncPlayback();
});
playButton.addEventListener('click', () => {
  if (player?.isPlaying) player.pause();
  else player?.play();
  syncPlayback();
});
seek.addEventListener('input', () => {
  player?.pause();
  player?.seek(seek.valueAsNumber);
  syncPlayback();
});
exportButtons.forEach(button => button.addEventListener('click', async () => {
  if (!scene || button.disabled) return;
  exporting = true;
  updateExportButtons();
  button.setAttribute('aria-busy', 'true');
  statusMessage = undefined;
  refreshMessages();
  try {
    await downloadExport(scene, button.dataset.format, button.dataset.mode as ExportMode);
  } catch { statusMessage = 'export.failed'; }
  finally {
    exporting = false;
    button.removeAttribute('aria-busy');
    updateExportButtons();
  }
  refreshMessages();
}));

localizeInterface();
scheduleRender(0);
void readBackgroundImage().then(async image => {
  if (!image || imageRevision !== 0) return;
  const url = await imageDataUrl(image.blob);
  if (imageRevision === 0) setBackgroundImage(image.name, url);
}).catch(() => { /* A restricted browser still supports backgrounds for the current session. */ }).finally(() => {
  if (imageRevision === 0) {
    imageLoading = false;
    updateExportButtons();
  }
});
