import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

test.use({ locale: 'en-US', reducedMotion: 'reduce' });

async function openGradient(page: Page, target: 'ink' | 'background') {
  const toggle = page.locator(`#${target}-gradient-toggle`);
  if (!await toggle.isVisible()) {
    await page.locator(`details:has(#${target}-gradient-toggle) > summary`).click();
  }
  return toggle;
}

test('keeps independent ink and canvas gradients across a draft reload', async ({ page }) => {
  await page.goto('/');
  const exported = page.locator('#export');
  await expect(exported).toBeEnabled();
  await page.locator('#settings-tab-appearance').click();

  await (await openGradient(page, 'ink')).check();
  await page.locator('#ink-gradient-from').fill('#2454af');
  await page.locator('#ink-gradient-to').fill('#ed6c40');
  await page.locator('#ink-gradient-angle').fill('135');
  await (await openGradient(page, 'background')).check();
  await page.locator('#background-gradient-from').fill('#ffddaa');
  await page.locator('#background-gradient-to').fill('#cbdcff');
  await page.locator('#background-gradient-angle').fill('25');

  const svg = page.locator('#drawing > svg');
  const inkStroke = svg.locator(':scope > g > g[stroke="none"]').first();
  const canvas = svg.locator(':scope > rect');
  await expect(exported).toBeEnabled();
  await expect(inkStroke).toHaveAttribute('fill', /^url\(#ink-path-gradient-/);
  await expect(canvas).toHaveAttribute('fill', 'url(#ink-background-gradient)');

  await page.reload();
  await expect(exported).toBeEnabled();
  await page.locator('#settings-tab-appearance').click();
  await expect(page.locator('#ink-gradient-toggle')).toBeChecked();
  await expect(page.locator('#ink-gradient-from')).toHaveValue('#2454af');
  await expect(page.locator('#ink-gradient-to')).toHaveValue('#ed6c40');
  await expect(page.locator('#ink-gradient-angle')).toHaveValue('135');
  await expect(page.locator('#background-gradient-toggle')).toBeChecked();
  await expect(page.locator('#background-gradient-from')).toHaveValue('#ffddaa');
  await expect(page.locator('#background-gradient-to')).toHaveValue('#cbdcff');
  await expect(page.locator('#background-gradient-angle')).toHaveValue('25');
  await expect(inkStroke).toHaveAttribute('fill', /^url\(#ink-path-gradient-/);
  await expect(canvas).toHaveAttribute('fill', 'url(#ink-background-gradient)');

  await (await openGradient(page, 'ink')).uncheck();
  await expect(inkStroke).toHaveAttribute('fill', '#171717');
  await expect(canvas).toHaveAttribute('fill', 'url(#ink-background-gradient)');
});

test('uploads an image over the canvas gradient, embeds it in SVG, and persists removal', async ({ page }) => {
  await page.goto('/');
  const exported = page.locator('#export');
  await expect(exported).toBeEnabled();
  await page.locator('#settings-tab-appearance').click();
  await (await openGradient(page, 'background')).check();
  const art = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 40;
    canvas.height = 20;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#ff8800';
    context.fillRect(0, 0, 20, 20);
    return canvas.toDataURL().split(',')[1];
  });
  await page.locator('#background-image').setInputFiles({
    name: 'canvas-art.png',
    mimeType: 'image/png',
    buffer: Buffer.from(art, 'base64'),
  });

  const svg = page.locator('#drawing > svg');
  const image = svg.locator(':scope > rect + image');
  await expect(image).toHaveAttribute('href', /^data:image\/[a-z]+;base64,/);
  await expect(image).toHaveAttribute('preserveAspectRatio', 'xMidYMid slice');
  await expect(svg.locator(':scope > rect')).toHaveAttribute('fill', 'url(#ink-background-gradient)');
  await expect(page.locator('#background-filename')).toHaveText('canvas-art.png');
  await expect(exported).toBeEnabled();

  const download = page.waitForEvent('download');
  await exported.click();
  const file = await readFile(await (await download).path(), 'utf8');
  expect(file).toMatch(/<rect [^>]+fill="url\(#ink-background-gradient\)"\/>\s+<image [^>]+href="data:image\//);

  await page.reload();
  await expect(image).toHaveAttribute('href', /^data:image\/[a-z]+;base64,/);
  await page.locator('#settings-tab-appearance').click();
  await expect(page.locator('#background-filename')).toHaveText('canvas-art.png');
  await page.locator('#remove-background').click();
  await expect(image).toHaveCount(0);
  await expect(svg.locator(':scope > rect')).toHaveAttribute('fill', 'url(#ink-background-gradient)');
  await expect(exported).toBeEnabled();

  await page.reload();
  await expect(exported).toBeEnabled();
  await page.locator('#settings-tab-appearance').click();
  await expect(image).toHaveCount(0);
  await expect(page.locator('#remove-background')).toBeHidden();
});
