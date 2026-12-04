import type { InlineStyle, ParagraphAlignment, TextFormatting, TextRun } from './types';

export interface TextRange {
  start: number;
  end: number;
}

function appendRun(runs: TextRun[], start: number, end: number, style: InlineStyle): void {
  if (start >= end || !Object.keys(style).length) return;
  const previous = runs.at(-1);
  if (previous?.end === start && Object.keys(previous.style).length === Object.keys(style).length
      && Object.entries(style).every(([key, value]) => JSON.stringify(value) === JSON.stringify(previous.style[key as keyof InlineStyle]))) {
    previous.end = end;
  } else {
    runs.push({ start, end, style });
  }
}

export function stylesInRange(runs: TextRun[], { start, end }: TextRange): TextRun[] {
  const result: TextRun[] = [];
  let cursor = start;
  for (const run of runs) {
    if (run.end <= start) continue;
    if (run.start >= end) break;
    if (run.start > cursor) result.push({ start: cursor, end: run.start, style: {} });
    cursor = Math.min(end, run.end);
    result.push({ start: Math.max(start, run.start), end: cursor, style: run.style });
  }
  if (cursor < end) result.push({ start: cursor, end, style: {} });
  return result;
}

export function formatRange(runs: TextRun[], range: TextRange, patch?: InlineStyle): TextRun[] {
  const result: TextRun[] = [];
  for (const run of runs) {
    if (run.start >= range.start) break;
    appendRun(result, run.start, Math.min(run.end, range.start), run.style);
  }
  if (patch) {
    for (const run of stylesInRange(runs, range)) {
      appendRun(result, run.start, run.end, { ...run.style, ...patch });
    }
  }
  for (const run of runs) {
    if (run.end > range.end) appendRun(result, Math.max(run.start, range.end), run.end, run.style);
  }
  return result;
}

function newlineCount(text: string): number {
  return text.split('\n').length - 1;
}

export function paragraphRange(text: string, range: TextRange): TextRange {
  return {
    start: newlineCount(text.slice(0, range.start)),
    end: newlineCount(text.slice(0, Math.max(range.start, range.end - 1))) + 1,
  };
}

export function alignParagraphs(paragraphs: ParagraphAlignment[], range: TextRange, alignment?: ParagraphAlignment['alignment']): ParagraphAlignment[] {
  const result = paragraphs.filter(paragraph => paragraph.index < range.start || paragraph.index >= range.end);
  if (alignment) {
    for (let index = range.start; index < range.end; index++) result.push({ index, alignment });
  }
  return result.sort((a, b) => a.index - b.index);
}

function findChange(before: string, after: string, selection: TextRange | undefined, caret: number): TextRange {
  const delta = after.length - before.length;
  if (selection && selection.end + delta >= selection.start
      && before.slice(0, selection.start) === after.slice(0, selection.start)
      && before.slice(selection.end) === after.slice(selection.end + delta)) return selection;
  if (delta < 0 && before.slice(0, caret) === after.slice(0, caret)
      && before.slice(caret - delta) === after.slice(caret)) return { start: caret, end: caret - delta };

  let start = 0;
  while (start < Math.min(before.length, after.length) && before[start] === after[start]) start++;
  let end = before.length;
  while (end > start && end + delta > start && before[end - 1] === after[end + delta - 1]) end--;
  return { start, end };
}

export function updateFormatting(formatting: TextFormatting, before: string, after: string, selection: TextRange | undefined, caret: number): TextFormatting {
  if (before === after) return formatting;
  if (!after) return { runs: [], paragraphs: [] };
  const { start, end } = findChange(before, after, selection, caret);
  const delta = after.length - before.length;
  const runs: TextRun[] = [];
  for (const run of formatting.runs) {
    if (run.start >= start) break;
    appendRun(runs, run.start, Math.min(run.end, start), run.style);
  }
  const inherited = formatting.runs.find(run => run.start <= start && start < run.end)
    ?? formatting.runs.find(run => run.end === start && start === end);
  if (inherited) appendRun(runs, start, end + delta, inherited.style);
  for (const run of formatting.runs) {
    if (run.end > end) appendRun(runs, Math.max(run.start, end) + delta, run.end + delta, run.style);
  }

  const first = newlineCount(before.slice(0, start));
  const removed = newlineCount(before.slice(start, end));
  const inserted = newlineCount(after.slice(start, end + delta));
  const paragraphs = formatting.paragraphs
    .filter(paragraph => paragraph.index < first || paragraph.index > first + removed)
    .map(paragraph => paragraph.index < first ? paragraph : { ...paragraph, index: paragraph.index + inserted - removed });
  const alignment = formatting.paragraphs.find(paragraph => paragraph.index === first)?.alignment;
  return { runs, paragraphs: alignParagraphs(paragraphs, { start: first, end: first + inserted + 1 }, alignment) };
}
