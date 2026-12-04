import { expect, test } from '@playwright/test';
import { fonts } from '../src/fonts';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

for (const definition of fonts) {
  test(`${definition.name} keeps supported ASCII inside the canvas, including thick strokes`, async ({ page }) => {
    const result = await page.evaluate(async ({ id, url }) => {
      const { loadFont, createScene, renderScene } = await import('/src/engine.ts');
      const font = await loadFont(url);
      const settings = {
        fontId: id, fontSize: 56, strokeWidth: 12, speed: 1,
        color: '#252832', lineHeight: 1.65, alignment: 'right' as const,
        background: 'transparent', loop: false, width: 280, padding: 24,
      };
      const text = Array.from({ length: 95 }, (_, index) => String.fromCharCode(index + 32)).join('');
      const scene = createScene(font, text, settings);
      const svg = renderScene(scene);
      document.body.append(svg);
      svg.pauseAnimations();
      svg.setCurrentTime(scene.duration + 0.01);
      const box = svg.querySelector('g')!.getBBox();
      const margin = settings.strokeWidth / 2;
      const bounds = {
        left: box.x - margin, top: box.y - margin,
        right: box.x + box.width + margin, bottom: box.y + box.height + margin,
      };
      svg.remove();
      return { unsupported: scene.unsupported, width: scene.width, height: scene.height, count: scene.strokes.length, bounds };
    }, definition);
    const missing = definition.id === 'italianno' ? ['[', ']', '_', '{', '}'] : ['[', ']', '{', '}'];
    expect(result.unsupported).toEqual(definition.source.name === 'Tegaki' ? missing : []);
    expect(result.count).toBeGreaterThan(94);
    expect(result.bounds.left).toBeGreaterThanOrEqual(0);
    expect(result.bounds.top).toBeGreaterThanOrEqual(0);
    expect(result.bounds.right).toBeLessThanOrEqual(result.width);
    expect(result.bounds.bottom).toBeLessThanOrEqual(result.height);
  });
}

test('word wrapping, long-word splitting and blank lines retain every stroke', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { loadFont, createScene } = await import('/src/engine.ts');
    const font = await loadFont('/fonts/satisfy.json');
    const settings = {
      fontId: 'satisfy', fontSize: 56, strokeWidth: 1.8, speed: 1,
      color: '#252832', lineHeight: 1.65, alignment: 'left' as const,
      background: 'transparent', loop: false, width: 240, padding: 24,
    };
    const text = 'Hello world\n\nSupercalifragilisticexpialidocious';
    const narrow = createScene(font, text, settings);
    const wide = createScene(font, text, { ...settings, width: 2000 });
    const getBaselines = (scene: typeof narrow) => [...new Set(scene.strokes.map((stroke) =>
      Number(stroke.transform.match(/^translate\([^ ]+ ([^)]+)\)/)![1]),
    ))];
    return {
      narrowCount: narrow.strokes.length, wideCount: wide.strokes.length,
      narrowBaselines: getBaselines(narrow), wideBaselines: getBaselines(wide),
      narrowHeight: narrow.height, wideHeight: wide.height,
    };
  });
  expect(result.narrowCount).toEqual(result.wideCount);
  expect(result.narrowBaselines.length).toBeGreaterThan(result.wideBaselines.length);
  expect(result.narrowHeight).toBeGreaterThan(result.wideHeight);
  // A blank manual line makes the baseline gap greater than one line step.
  expect(result.wideBaselines[1] - result.wideBaselines[0]).toBeGreaterThan(150);
});

test('normalization, unsupported reporting and speed have predictable results', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { loadFont, createScene, normalizeText } = await import('/src/engine.ts');
    const font = await loadFont('/fonts/satisfy.json');
    const settings = {
      fontId: 'satisfy', fontSize: 56, strokeWidth: 1.8, speed: 1,
      color: '#252832', lineHeight: 1.65, alignment: 'left' as const,
      background: 'transparent', loop: false, width: 600, padding: 24,
    };
    const first = createScene(font, '“Hello”—it’s\u00a0me…\tA\r\n中🙂中', settings);
    const second = createScene(font, first.text, { ...settings, speed: 2 });
    return {
      normalized: normalizeText('“Hello”—it’s\u00a0me…\tA\r\n中🙂中'),
      unsupported: first.unsupported, duration: first.duration, fasterDuration: second.duration,
      strokeCount: first.strokes.length, fasterCount: second.strokes.length,
      ordered: first.strokes.every((stroke, index) => stroke.end > stroke.start && (!index || stroke.start > first.strokes[index - 1].end)),
    };
  });
  expect(result.normalized).toBe('"Hello"-it\'s me...    A\n中🙂中');
  expect(result.unsupported).toEqual(['中', '🙂']);
  expect(result.fasterCount).toEqual(result.strokeCount);
  expect(result.fasterDuration).toBeCloseTo(result.duration / 2, 8);
  expect(result.ordered).toBe(true);
});

test('mixed fonts share a baseline while inline size, width and speed stay local', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { loadFont, createScene } = await import('/src/engine.ts');
    const [satisfy, caveat] = await Promise.all([loadFont('/fonts/satisfy.json'), loadFont('/fonts/caveat.json')]);
    const settings = {
      fontId: 'satisfy', fontSize: 56, strokeWidth: 1.8, speed: 1,
      color: '#252832', lineHeight: 1.65, alignment: 'left' as const,
      background: 'transparent', loop: false, width: 480, padding: 24,
    };
    const inline = { fontId: 'caveat', fontSize: 88, strokeWidth: 3.6, speed: 2, color: '#993355' };
    const scene = createScene(satisfy, 'ABA', settings, {
      runs: [{ start: 1, end: 2, style: inline }],
      paragraphs: [],
    }, id => id === 'caveat' ? caveat : undefined);
    const plain = createScene(satisfy, 'A', settings).strokes;
    const brush = createScene(caveat, 'B', { ...settings, ...inline }).strokes;
    const strokeTimes = (strokes: typeof plain) => strokes.map(stroke => stroke.end - stroke.start);
    return {
      baselines: [...new Set(scene.strokes.map(stroke => stroke.transform.match(/^translate\([^ ]+ ([^)]+)\)/)![1]))],
      fonts: scene.fontIds,
      plainTimes: strokeTimes(scene.strokes.filter(stroke => !stroke.appearance)),
      expectedPlainTimes: [...strokeTimes(plain), ...strokeTimes(plain)],
      brushTimes: strokeTimes(scene.strokes.filter(stroke => stroke.brush)),
      expectedBrushTimes: strokeTimes(brush),
      brushAppearances: scene.strokes.filter(stroke => stroke.brush).map(stroke => stroke.appearance),
      expectedScale: inline.fontSize / caveat.p.tf,
    };
  });
  expect(result.baselines).toHaveLength(1);
  expect(result.fonts).toEqual(['satisfy', 'caveat']);
  expect(result.plainTimes).toHaveLength(result.expectedPlainTimes.length);
  result.plainTimes.forEach((duration, index) => expect(duration).toBeCloseTo(result.expectedPlainTimes[index], 10));
  expect(result.brushTimes).toHaveLength(result.expectedBrushTimes.length);
  result.brushTimes.forEach((duration, index) => expect(duration).toBeCloseTo(result.expectedBrushTimes[index], 10));
  for (const appearance of result.brushAppearances) {
    expect(appearance).toMatchObject({ color: '#993355', strokeWidth: 3.6, scale: result.expectedScale });
  }
});

test('paragraph alignment follows wrapped lines and inline offsets survive normalization', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { loadFont, createScene } = await import('/src/engine.ts');
    const font = await loadFont('/fonts/satisfy.json');
    const settings = {
      fontId: 'satisfy', fontSize: 48, strokeWidth: 1.8, speed: 1,
      color: '#252832', lineHeight: 1.65, alignment: 'left' as const,
      background: 'transparent', loop: false, width: 240, padding: 24,
    };
    const input = '🙂… Alpha Beta Gamma\r\nBottom';
    const left = createScene(font, input, settings);
    const mixed = createScene(font, input, settings, {
      runs: [{ start: 2, end: 3, style: { color: '#993355' } }],
      paragraphs: [{ index: 0, alignment: 'right' }],
    });
    const firstXByLine = (scene: typeof left) => {
      const positions = new Map<number, number>();
      for (const stroke of scene.strokes) {
        const [, x, y] = stroke.transform.match(/^translate\(([^ ]+) ([^)]+)\)/)!;
        if (!positions.has(Number(y))) positions.set(Number(y), Number(x));
      }
      return [...positions.values()];
    };
    const dots = createScene(font, '...', settings).strokes.map(stroke => stroke.d);
    return {
      starts: firstXByLine(left),
      alignedStarts: firstXByLine(mixed),
      time: left.duration,
      alignedTime: mixed.duration,
      unsupported: mixed.unsupported,
      styled: mixed.strokes.filter(stroke => stroke.appearance?.color === '#993355').map(stroke => stroke.d),
      dots,
    };
  });
  expect(result.starts.length).toBeGreaterThan(2);
  expect(result.alignedStarts).toHaveLength(result.starts.length);
  result.starts.slice(0, -1).forEach((start, index) => expect(result.alignedStarts[index]).toBeGreaterThan(start));
  expect(result.alignedStarts.at(-1)).toBe(result.starts.at(-1));
  expect(result.alignedTime).toBe(result.time);
  expect(result.unsupported).toEqual(['🙂']);
  expect(result.styled).toEqual(result.dots);
});

test('SVG transport pauses, seeks, restarts and holds a completed loop', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { loadFont, createScene, renderScene, Player } = await import('/src/engine.ts');
    const font = await loadFont('/fonts/satisfy.json');
    const settings = {
      fontId: 'satisfy', fontSize: 56, strokeWidth: 1.8, speed: 1,
      color: '#252832', lineHeight: 1.65, alignment: 'left' as const,
      background: 'transparent', loop: false, width: 600, padding: 24,
    };
    const scene = createScene(font, 'Hello', settings);
    const svg = renderScene(scene);
    document.body.append(svg);
    const player = new Player(svg, scene);
    const initiallyPaused = svg.animationsPaused();
    player.seek(scene.duration / 2);
    const seekTime = player.currentTime;
    player.play();
    const playing = player.isPlaying;
    player.pause();
    const paused = !player.isPlaying && svg.animationsPaused();
    player.seek(scene.duration);
    const completed = player.currentTime;
    player.restart();
    const restarted = player.isPlaying && player.currentTime < 0.1;
    player.destroy();
    svg.remove();
    const loopScene = createScene(font, 'Hi', { ...settings, loop: true });
    const loopSvg = renderScene(loopScene);
    document.body.append(loopSvg);
    const loopPlayer = new Player(loopSvg, loopScene);
    loopSvg.setCurrentTime(loopScene.duration + 0.5);
    const heldTime = loopPlayer.currentTime;
    loopSvg.setCurrentTime(loopScene.duration + 1.25);
    const nextCycle = loopPlayer.currentTime;
    loopPlayer.destroy();
    loopSvg.remove();
    return { initiallyPaused, seekTime, duration: scene.duration, playing, paused, completed, restarted, heldTime, loopDuration: loopScene.duration, nextCycle };
  });
  expect(result.initiallyPaused).toBe(true);
  expect(result.seekTime).toBeCloseTo(result.duration / 2, 5);
  expect(result.playing).toBe(true);
  expect(result.paused).toBe(true);
  expect(result.completed).toBeCloseTo(result.duration, 5);
  expect(result.restarted).toBe(true);
  expect(result.heldTime).toBeCloseTo(result.loopDuration, 5);
  expect(result.nextCycle).toBeCloseTo(0.25, 5);
});
