import { fonts } from './fonts';
import { icons } from './icons';
import { getLocale, locales, t } from './i18n';
import type { MessageKey } from './i18n';

export const numericSettings = {
  fontSize: { label: 'settings.size', min: 28, max: 96, step: 1, unit: 'px' },
  lineHeight: { label: 'settings.lineHeight', min: 1.3, max: 2.4, step: 0.05, unit: '×' },
  speed: { label: 'settings.speed', min: 0.25, max: 3, step: 0.25, unit: '×' },
  strokeWidth: { label: 'settings.stroke', min: 0.8, max: 4, step: 0.1, unit: 'px' },
  eraseSpeed: { label: 'settings.eraseSpeed', min: 0.25, max: 3, step: 0.25, unit: '×' },
  holdDuration: { label: 'settings.holdDuration', min: 0, max: 30, step: 0.1, unit: 's' },
  blankDuration: { label: 'settings.blankDuration', min: 0, max: 30, step: 0.1, unit: 's' },
} as const;
export type NumericSetting = keyof typeof numericSettings;
export const numericKeys = Object.keys(numericSettings) as NumericSetting[];
export const alignmentOptions = [
  { value: 'left', label: 'settings.left', icon: icons.alignLeft },
  { value: 'center', label: 'settings.center', icon: icons.alignCenter },
  { value: 'right', label: 'settings.right', icon: icons.alignRight },
] as const;
export const colorSettings = {
  color: { label: 'settings.color', custom: 'settings.customColor', hex: 'settings.hexColor', palette: 'settings.palette', paletteId: 'palette' },
  background: { label: 'settings.background', custom: 'settings.customBackground', hex: 'settings.hexBackground', palette: 'settings.backgroundPalette', paletteId: 'background-palette' },
} as const;
export type ColorSetting = keyof typeof colorSettings;
export const colorKeys = Object.keys(colorSettings) as ColorSetting[];
export const gradientTargets = ['ink', 'background'] as const;
export type GradientTarget = typeof gradientTargets[number];

const settingsTabs = [
  { id: 'typography', label: 'settings.typography' },
  { id: 'appearance', label: 'settings.appearance' },
  { id: 'writing', label: 'settings.writing' },
] as const;

function copy(key: MessageKey): string {
  return `<span data-i18n="${key}">${t(key)}</span>`;
}

function colorControl(key: ColorSetting): string {
  const { label, custom, hex, palette, paletteId } = colorSettings[key];
  return `
    <div id="${key}-field" class="color-field">
      <div class="label-row"><label for="${key}-value" data-i18n="${label}">${t(label)}</label><input id="${key}-value" class="value-input" type="text" data-i18n-aria-label="${hex}" data-i18n-title="settings.hexColorHint" aria-label="${t(hex)}" title="${t('settings.hexColorHint')}" spellcheck="false" autocomplete="off" autocapitalize="off" /></div>
      <div id="${paletteId}" class="colors" role="group" data-i18n-aria-label="${palette}" aria-label="${t(palette)}">
        <div id="${paletteId}-swatches" class="palette-swatches"></div>
        <div class="custom-color"><input id="${key}" type="color" data-i18n-aria-label="${custom}" aria-label="${t(custom)}" /><span aria-hidden="true">${icons.plus}</span></div>
      </div>
    </div>
  `;
}

function numericControl(key: NumericSetting, slider = true): string {
  const { label, min, max, step, unit } = numericSettings[key];
  return `
    <div class="control${slider ? '' : ' compact-control'}">
      <div class="label-row">
        <label for="${key}-value" data-i18n="${label}">${t(label)}</label>
        <div class="value-input numeric-value"><input id="${key}-value" type="number" min="${min}" max="${max}" step="${step}" inputmode="${step === 1 ? 'numeric' : 'decimal'}" /><span aria-hidden="true">${unit}</span></div>
      </div>
      ${slider ? `<input id="${key}" type="range" min="${min}" max="${max}" step="${step}" data-i18n-aria-label="${label}" aria-label="${t(label)}" />` : ''}
    </div>
  `;
}

function gradientControl(target: GradientTarget): string {
  const label = target === 'ink' ? 'studio.inkGradient' : 'studio.backgroundGradient';
  return `
    <details class="gradient-control">
      <summary>${copy(label)}<span id="${target}-gradient-preview" class="gradient-preview" aria-hidden="true" hidden></span></summary>
      <div class="gradient-content">
        <label class="gradient-toggle"><input id="${target}-gradient-toggle" type="checkbox" />${copy('studio.useGradient')}</label>
        <fieldset id="${target}-gradient-fields" class="gradient-fields" disabled>
          <label>${copy('studio.gradientStart')}<input id="${target}-gradient-from" type="color" /></label>
          <label>${copy('studio.gradientEnd')}<input id="${target}-gradient-to" type="color" /></label>
          <label>${copy('studio.gradientAngle')}<input id="${target}-gradient-angle" type="number" step="1" /></label>
        </fieldset>
      </div>
    </details>
  `;
}

export function workspaceMarkup(): string {
  return `
  <header class="header">
    <a class="brand" href="./" aria-label="Ink">${icons.pen}<span>Ink <span class="brand-studio">Studio</span></span></a>
    <div class="header-actions">
      <button id="theme-toggle" class="header-control" type="button"></button>
      <div class="language-switcher">
        <button id="language-toggle" class="header-control" type="button" aria-haspopup="menu" aria-controls="language-menu" aria-expanded="false" data-i18n-aria-label="language.label" data-i18n-title="language.label">${icons.languages}</button>
        <div id="language-menu" class="language-menu" role="menu" aria-labelledby="language-toggle" hidden>
          ${locales.map(locale => `<button type="button" role="menuitemradio" aria-checked="${locale.code === getLocale()}" tabindex="-1" data-locale="${locale.code}" lang="${locale.code}"><span>${locale.name}</span>${icons.check}</button>`).join('')}
        </div>
      </div>
    </div>
  </header>
  <main>
    <h1 class="sr-only" data-i18n="app.description">${t('app.description')}</h1>
    <div class="workspace">
      <div class="composition">
        <section class="editor" aria-labelledby="text-title">
          <div class="panel-heading">
            <h2 id="text-title" class="panel-title">${icons.type}${copy('text.label')}</h2>
            <span id="count" class="muted"></span>
          </div>
          <div class="text-panel">
            <label class="sr-only" for="text" data-i18n="text.label">${t('text.label')}</label>
            <div class="text-editor">
              <div id="text-marks" aria-hidden="true"></div>
              <textarea id="text" spellcheck="false" data-i18n-placeholder="text.placeholder" placeholder="${t('text.placeholder')}" aria-describedby="selection-note warning"></textarea>
            </div>
            <div class="inline-actions">
              <p id="selection-note" class="selection-note"></p>
              <button id="clear-formatting" class="text-button" type="button" hidden>${copy('studio.clearFormatting')}</button>
            </div>
            <p id="warning" class="warning" role="status" hidden></p>
          </div>
        </section>
        <section class="preview-panel" data-i18n-aria-label="preview.label" aria-label="${t('preview.label')}">
          <div class="panel-heading preview-heading">
            <h2 class="panel-title">${icons.canvas}${copy('preview.label')}</h2>
            <span id="canvas-size" class="canvas-size muted"></span>
          </div>
          <div class="canvas-preview">
            <div class="paper-area"><div id="paper" class="paper checkered"><div id="drawing" class="drawing"></div><div id="empty" class="empty-state"><span id="empty-message">${t('preview.loading')}</span><button id="retry" type="button" data-i18n="preview.retry" hidden>${t('preview.retry')}</button></div></div></div>
          </div>
          <div class="transport">
            <button id="play-toggle" class="replay-control play-control" type="button" disabled>${icons.play}</button>
            <button id="replay" class="replay-control" type="button" data-i18n-aria-label="player.replay" data-i18n-title="player.replay" aria-label="${t('player.replay')}" title="${t('player.replay')}" disabled>${icons.replay}</button>
            <input id="seek" type="range" min="0" max="1" step="any" value="0" data-i18n-aria-label="studio.playhead" aria-label="${t('studio.playhead')}" disabled />
            <output id="timecode" for="seek" aria-live="off"></output>
          </div>
          <div class="preview-actions">
            <div class="export-controls">
              <button id="export" class="preview-control" type="button" data-format="svg" data-mode="animated" disabled>${icons.download}<span data-i18n="export.animated">${t('export.animated')}</span></button>
              <button id="export-static" class="preview-control" type="button" data-format="svg" data-mode="static" disabled>${icons.download}<span data-i18n="export.static">${t('export.static')}</span></button>
              <button id="export-png" class="preview-control" type="button" data-format="png" data-mode="static" disabled>${icons.download}<span data-i18n="export.png">${t('export.png')}</span></button>
              <button id="export-gif" class="preview-control" type="button" data-format="gif" data-mode="animated" disabled>${icons.download}<span data-i18n="export.gif">${t('export.gif')}</span></button>
              <button id="export-video" class="preview-control" type="button" data-format="video" data-mode="animated" data-i18n-title="export.videoHint" title="${t('export.videoHint')}" disabled>${icons.download}<span data-i18n="export.video">${t('export.video')}</span></button>
            </div>
            <span id="status" class="preview-status" role="status">${t('preview.loading')}</span>
          </div>
        </section>
      </div>
      <section class="inspector" aria-labelledby="inspector-title">
        <div class="panel-heading">
          <h2 id="inspector-title" class="panel-title">${icons.settings}${copy('studio.inspector')}</h2>
        </div>
        <div class="scope-row">
          <span id="format-scope"></span>
          <button id="change-scope" class="text-button" type="button" hidden></button>
        </div>
        <div id="settings-tabs" class="settings-tabs" role="tablist" aria-labelledby="inspector-title">
          ${settingsTabs.map(({ id, label }, index) => `<button type="button" id="settings-tab-${id}" role="tab" aria-controls="settings-panel-${id}" aria-selected="${index === 0}" tabindex="${index === 0 ? 0 : -1}">${copy(label)}</button>`).join('')}
        </div>
        <div class="settings-panels">
          <section id="settings-panel-typography" class="settings-group" role="tabpanel" aria-labelledby="settings-tab-typography">
            <div class="group-fields">
              <div class="field"><label for="font" data-i18n="font.label">${t('font.label')}</label><select id="font">${fonts.map(font => `<option value="${font.id}" data-i18n="${font.nameKey}">${t(font.nameKey)}</option>`).join('')}</select></div>
              <div class="paired-controls">
                ${numericControl('fontSize')}
                ${numericControl('lineHeight')}
              </div>
              ${numericControl('strokeWidth')}
              <div class="field">
                <span id="alignment-label" class="field-label" data-i18n="settings.alignment">${t('settings.alignment')}</span>
                <div id="alignment" class="alignment-controls" role="group" aria-labelledby="alignment-label">
                  ${alignmentOptions.map(({ value, label, icon }) => `<button type="button" data-alignment="${value}" data-i18n-aria-label="${label}" data-i18n-title="${label}" aria-label="${t(label)}" title="${t(label)}" aria-pressed="false">${icon}</button>`).join('')}
                </div>
              </div>
            </div>
          </section>
          <section id="settings-panel-appearance" class="settings-group appearance-group" role="tabpanel" aria-labelledby="settings-tab-appearance" hidden>
            <div class="group-fields">
              ${colorControl('color')}
              ${gradientControl('ink')}
              ${colorControl('background')}
              ${gradientControl('background')}
              <div class="background-image-control">
                <label for="background-image">${copy('studio.backgroundImage')}</label>
                <div class="background-image-actions">
                  <button id="upload-background" class="upload-control" type="button">${icons.image}${copy('studio.chooseImage')}</button>
                  <input id="background-image" type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp,image/x-icon" hidden />
                  <button id="remove-background" class="text-button" type="button" hidden>${copy('studio.removeImage')}</button>
                </div>
                <p id="background-filename" class="muted" hidden></p>
                <p id="background-message" class="warning" role="status" hidden></p>
              </div>
            </div>
          </section>
          <section id="settings-panel-writing" class="settings-group writing-group" role="tabpanel" aria-labelledby="settings-tab-writing" hidden>
            <div class="group-fields">
              ${numericControl('speed')}
              <div class="playback-options">
                <label class="checkbox-label" for="loop"><span class="option-label">${icons.repeat}<span data-i18n="settings.loop">${t('settings.loop')}</span></span><input id="loop" type="checkbox" /></label>
                <label class="checkbox-label" for="erase"><span class="option-label">${icons.eraser}<span id="smooth-loop-label" data-i18n="settings.erase">${t('settings.erase')}</span></span><input id="erase" type="checkbox" aria-controls="erase-settings" /></label>
                <fieldset id="erase-settings" class="erase-settings" aria-labelledby="smooth-loop-label" disabled>
                  ${numericControl('eraseSpeed')}
                  ${numericControl('holdDuration', false)}
                  ${numericControl('blankDuration', false)}
                </fieldset>
              </div>
            </div>
          </section>
        </div>
      </section>
    </div>
  </main>
`;
}
