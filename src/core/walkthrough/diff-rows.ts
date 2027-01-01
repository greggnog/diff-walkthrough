import type { Review } from '../git/change-set.ts';
import { splitLines } from '../git/parse-diff.ts';
import { rangeOf } from './check-outline.ts';
import type { DiffGap, DiffViewRow, FileDiff } from './diff-types.ts';
import { findFunction } from './function-name.ts';
import { filePath, type ChangedFile, type CodeReference } from './model.ts';

const CONTEXT_LINES = 3;

export interface FileRow {
  type: 'context' | 'added' | 'removed';
  oldLine?: number;
  newLine?: number;
  text: string;
  /** For changed lines: where the line is in its block. */
  blockId?: string;
  position?: number;
}

/** Every line of a changed file, old and new, in the order in which a diff shows them. */
export interface FileRows {
  file: ChangedFile;
  rows: FileRow[];
  /** Positions in `rows` that lines are missing before, because the full file is not known. */
  breaks: Set<number>;
}

export interface RowRange {
  from: number;
  to: number;
}

export function buildFileRows(review: Review, file: ChangedFile): FileRows {
  const path = filePath(file);
  return (
    rowsFromContent(file, file.newPath === null ? '' : review.contents.get(path)) ??
    rowsFromHunks(review, file)
  );
}

/** Puts the removed lines back into the new version of the file. */
function rowsFromContent(file: ChangedFile, content?: string): FileRows | undefined {
  if (content === undefined) return undefined;
  const lines = splitLines(content);
  const rows: FileRow[] = [];
  let oldLine = 1;
  let newLine = 1;
  const addContext = (count: number) => {
    for (let index = 0; index < count; index++) {
      rows.push({ type: 'context', oldLine, newLine, text: lines[newLine - 1] ?? '' });
      oldLine++;
      newLine++;
    }
  };

  for (const block of file.blocks) {
    const first = block.lines[0]!;
    addContext(first.line - (first.type === 'removed' ? oldLine : newLine));
    for (const [index, { type, line, text }] of block.lines.entries()) {
      // Git filters, such as Git LFS, make the file on disk differ from what Git compares.
      if (type === 'added' && lines[line - 1] !== text.replace(/\r$/, '')) return undefined;
      const place = { blockId: block.id, position: index + 1 };
      if (type === 'removed') rows.push({ type, oldLine: oldLine++, text, ...place });
      else rows.push({ type, newLine: newLine++, text, ...place });
    }
  }
  addContext(lines.length - newLine + 1);
  return { file, rows, breaks: new Set() };
}

/** Uses only the lines in the diff, with unknown lines between its parts. */
function rowsFromHunks(review: Review, file: ChangedFile): FileRows {
  const rows: FileRow[] = [];
  const breaks = new Set<number>();
  for (const hunk of review.hunks.get(filePath(file)) ?? []) {
    breaks.add(rows.length);
    for (const row of hunk.rows) {
      if (row.type === 'context') {
        rows.push(row);
        continue;
      }
      const { type, line, text } = row.block.lines[row.position - 1]!;
      const number = type === 'added' ? { newLine: line } : { oldLine: line };
      rows.push({ type, ...number, text, blockId: row.block.id, position: row.position });
    }
  }
  breaks.add(rows.length);
  return { file, rows, breaks };
}

/** The part of a file that a step covers, with a few lines around it and any that were asked for. */
export function selectStepRows(
  { file, rows: allRows, breaks }: FileRows,
  refs: CodeReference[],
  shown: RowRange[] = [],
): FileDiff {
  const covered = new Map(
    file.blocks.map((block) => [
      block.id,
      refs.filter((ref) => ref.blockId === block.id).map((ref) => rangeOf(ref, block)),
    ]),
  );
  const isCovered = ({ blockId, position }: FileRow) =>
    blockId !== undefined &&
    (covered.get(blockId) ?? []).some(({ from, to }) => position! >= from && position! <= to);

  // Lines that another step removes no longer exist in the result, so showing them here would confuse.
  const rows: { row: FileRow; own: boolean; afterBreak: boolean }[] = [];
  let pendingBreak = false;
  allRows.forEach((row, index) => {
    pendingBreak ||= breaks.has(index);
    const own = isCovered(row);
    if (row.type === 'removed' && !own) return;
    rows.push({ row, own, afterBreak: pendingBreak });
    pendingBreak = false;
  });
  const endsWithBreak = pendingBreak || breaks.has(allRows.length);

  const visible = new Set<number>();
  const show = (from: number, to: number) => {
    for (let index = Math.max(0, from); index <= Math.min(rows.length - 1, to); index++) {
      visible.add(index);
    }
  };
  rows.forEach(({ own }, index) => own && show(index - CONTEXT_LINES, index + CONTEXT_LINES));
  for (const { from, to } of shown) show(from, to);

  const lines = rows.map(({ row }) => row.text);
  const hiddenFunctionAt = (start: number) => {
    let index = start;
    while (visible.has(index) && !(rows[index]!.own && lines[index]!.trim() !== '')) index++;
    const found = visible.has(index) ? findFunction(filePath(file), lines, index) : undefined;
    return found && !visible.has(found.position) ? found.name : undefined;
  };

  const result: DiffViewRow[] = [];
  let hiddenFrom: number | undefined;
  const addGap = (to: number, place: DiffGap['place']) => {
    if (hiddenFrom === undefined) return;
    const within = hiddenFunctionAt(to + 1);
    result.push({
      type: 'gap',
      from: hiddenFrom,
      to,
      place,
      canShow: true,
      ...(within !== undefined && { within }),
    });
    hiddenFrom = undefined;
  };
  rows.forEach(({ row, own, afterBreak }, index) => {
    if (!visible.has(index)) {
      hiddenFrom ??= index;
      return;
    }
    addGap(index - 1, result.length === 0 ? 'start' : 'middle');
    if (afterBreak && result.length > 0 && result.at(-1)?.type !== 'gap') {
      result.push({ type: 'gap', from: index, to: index, place: 'middle', canShow: false });
    }
    const type = row.type === 'context' || own ? row.type : 'other';
    result.push({
      type,
      ...(row.oldLine !== undefined && { oldLine: row.oldLine }),
      ...(row.newLine !== undefined && { newLine: row.newLine }),
      content: row.text,
    });
  });
  addGap(rows.length - 1, 'end');
  if (endsWithBreak && breaks.size > 0 && result.at(-1)?.type !== 'gap' && file.kind !== 'added') {
    result.push({ type: 'gap', from: rows.length, to: rows.length, place: 'end', canShow: false });
  }

  return {
    path: filePath(file),
    oldPath: file.oldPath,
    kind: file.kind,
    rows: result,
    adds: rows.some(({ row, own }) => own && row.type === 'added'),
    removes: rows.some(({ row, own }) => own && row.type === 'removed'),
  };
}
