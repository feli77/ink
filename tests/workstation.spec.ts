import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { RenderSettings, TextFormatting } from '../src/types';

test.use({ locale: 'en-US', reducedMotion: 'reduce' });

async function selectText(page: Page, start: number, end: number) {
  await page.locator('#text').evaluate((editor: HTMLTextAreaElement, range) => {
    editor.focus();
    editor.setSelectionRange(range.start, range.end);
  }, { start, end });
  await expect(page.getByRole('button', { name: 'Edit selection', pressed: true })).toBeVisible();
}

function readDraft(page: Page): Promise<{ text: string; settings: RenderSettings; formatting: TextFormatting }> {
  return page.evaluate(() => JSON.parse(localStorage.getItem('ink.draft.v1')!));
}

test('styles selected words independently and aligns their entire paragraph', async ({ page }) => {
  await page.goto('/');
  await page.locator('#text').fill('Hello word\nOther line');
  await selectText(page, 6, 10);
  await page.locator('#font').selectOption('caveat');
  await page.locator('#fontSize-value').fill('84');
  await page.locator('#strokeWidth-value').fill('3.2');
  await page.locator('#settings-tab-writing').click();
  await page.locator('#speed-value').fill('2');
  await page.locator('#settings-tab-appearance').click();
  await page.locator('#color').fill('#ae5fdf');
  await expect(page.locator('#palette [data-color="#ae5fdf"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#settings-tab-typography').click();
  await page.locator('#alignment [data-alignment="center"]').click();
  await expect(page.locator('#export')).toBeEnabled();
  await expect(page.locator('#text-marks .formatted')).toHaveText('word');
  await expect(page.locator('#drawing metadata')).toContainText('Ink Flourish');
  await expect(page.locator('#drawing metadata')).toContainText('Caveat');
  await expect(page.locator('#drawing > svg > g > g[fill="#ae5fdf"]').first()).toBeAttached();

  const draft = await readDraft(page);
  expect(draft.settings).toMatchObject({ fontId: 'ink-flourish', fontSize: 56, strokeWidth: 1.8, speed: 1, color: '#171717', alignment: 'left' });
  expect(draft.formatting).toEqual({
    runs: [{ start: 6, end: 10, style: { fontId: 'caveat', fontSize: 84, strokeWidth: 3.2, speed: 2, color: '#ae5fdf', inkGradient: null } }],
    paragraphs: [{ index: 0, alignment: 'center' }],
  });

  await page.locator('#change-scope').click();
  await expect(page.locator('#font')).toHaveValue('ink-flourish');
  await page.locator('#fontSize-value').fill('60');
  await page.locator('#change-scope').click();
  await expect(page.locator('#fontSize-value')).toHaveValue('84');

  await page.reload();
  await expect(page.locator('#export')).toBeEnabled();
  await selectText(page, 6, 10);
  await expect(page.locator('#font')).toHaveValue('caveat');
  await expect(page.locator('#alignment [data-alignment="center"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#clear-formatting').click();
  await expect(page.locator('#fontSize-value')).toHaveValue('60');
  await expect(page.locator('#export')).toBeEnabled();
  await expect(page.locator('#drawing metadata')).not.toContainText('Caveat');
  expect((await readDraft(page)).formatting).toEqual({ runs: [], paragraphs: [] });
});

test('keeps styles with their text when editing across run and paragraph boundaries', async ({ page }) => {
  await page.goto('/');
  const editor = page.locator('#text');
  await editor.fill('ABCCDE\nFG');
  await selectText(page, 2, 4);
  await page.locator('#settings-tab-appearance').click();
  await page.locator('#palette [data-color="#ff677d"]').click();
  await page.locator('#settings-tab-typography').click();
  await page.locator('#alignment [data-alignment="right"]').click();
  await selectText(page, 7, 9);
  await page.locator('#alignment [data-alignment="center"]').click();

  await editor.press('Control+Home');
  await editor.press('Enter');
  await editor.press('X');
  await expect(editor).toHaveValue('\nXABCCDE\nFG');
  await expect(page.locator('#text-marks .formatted')).toHaveText('CC');
  expect((await readDraft(page)).formatting).toMatchObject({
    runs: [{ start: 4, end: 6, style: { color: '#ff677d' } }],
    paragraphs: [{ index: 0, alignment: 'right' }, { index: 1, alignment: 'right' }, { index: 2, alignment: 'center' }],
  });
  await selectText(page, 5, 7);
  await editor.press('Y');
  await expect(editor).toHaveValue('\nXABCYE\nFG');
  await expect(page.locator('#text-marks .formatted')).toHaveText('CY');
  expect((await readDraft(page)).formatting.runs).toMatchObject([{ start: 4, end: 6, style: { color: '#ff677d' } }]);
});

test('pauses and seeks the preview timeline without changing the canvas on resize', async ({ page }) => {
  await page.goto('/');
  const svg = page.locator('#drawing > svg');
  const play = page.locator('#play-toggle');
  const seek = page.locator('#seek');
  await expect(play).toBeEnabled();
  const viewBox = await svg.getAttribute('viewBox');
  await seek.fill('0.5');
  await expect(page.locator('#timecode')).toContainText('0:00.5');
  expect(await svg.evaluate((root: SVGSVGElement) => root.getCurrentTime())).toBeCloseTo(0.5);
  await play.click();
  await expect(play).toHaveAccessibleName('Pause');
  await expect.poll(() => svg.evaluate((root: SVGSVGElement) => root.getCurrentTime())).toBeGreaterThan(0.55);
  await play.click();
  await expect(play).toHaveAccessibleName('Play');
  expect(await svg.evaluate((root: SVGSVGElement) => root.animationsPaused())).toBe(true);
  await page.setViewportSize({ width: 320, height: 800 });
  await expect(svg).toHaveAttribute('viewBox', viewBox!);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('shows the default canvas directly and writes and erases at ten times the normal speed', async ({ page }) => {
  await page.goto('/');
  await page.locator('#text').fill('Ink');
  await expect(page.locator('#export')).toBeEnabled();
  await expect(page.locator('#font')).toHaveValue('ink-flourish');
  await expect(page.locator('#change-scope')).toBeHidden();
  await expect(page.locator('.paper-area')).toHaveCSS('background-image', 'none');
  await expect(page.locator('.paper-area')).toHaveCSS('padding', '0px');
  const duration = async () => Number(await page.locator('#seek').getAttribute('max'));
  const normalDuration = await duration();

  await page.locator('#settings-tab-writing').click();
  await page.locator('#speed').fill('10');
  await expect(page.locator('#speed-value')).toHaveValue('10');
  await expect.poll(duration).toBeCloseTo(normalDuration / 10, 4);

  await page.locator('#erase').check();
  await page.locator('#holdDuration-value').fill('0');
  await page.locator('#eraseSpeed').fill('10');
  await expect(page.locator('#eraseSpeed-value')).toHaveValue('10');
  await expect.poll(duration).toBeCloseTo(normalDuration * 2 / 10, 4);
});

test('switches setting tabs by keyboard and pointer without rebuilding the preview', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#export')).toBeEnabled();
  const drawing = (await page.locator('#drawing > svg').elementHandle())!;
  const tablist = page.getByRole('tablist', { name: 'Properties' });
  const typography = tablist.getByRole('tab', { name: 'Font & layout' });
  const appearance = tablist.getByRole('tab', { name: 'Color & canvas' });
  const writing = tablist.getByRole('tab', { name: 'Writing & playback' });
  await expect(typography).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel')).toHaveAccessibleName('Font & layout');

  await typography.press('ArrowLeft');
  await expect(writing).toBeFocused();
  await expect(page.getByRole('tabpanel')).toHaveAccessibleName('Writing & playback');
  await writing.press('ArrowRight');
  await expect(typography).toBeFocused();
  await typography.press('End');
  await expect(writing).toBeFocused();
  await writing.press('Home');
  await expect(typography).toBeFocused();

  await appearance.click();
  await expect(tablist.getByRole('tab', { selected: true })).toHaveText('Color & canvas');
  await expect(page.getByRole('tabpanel')).toHaveAccessibleName('Color & canvas');
  await appearance.press('Tab');
  await expect(page.locator('#color-value')).toBeFocused();
  expect(await drawing.evaluate(element => element === document.querySelector('#drawing > svg'))).toBe(true);
});
