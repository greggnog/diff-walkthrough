import type { Review } from '../git/change-set.ts';
import type { DiffHunk } from '../git/parse-diff.ts';
import type { CommentLocation } from './model.ts';

export type Side = CommentLocation['side'];

export interface NumberedLine {
  line: number;
  text: string;
}

/**
 * The lines of a file that GitHub accepts comments on, on one side. Each section of the diff is separate, because
 * a comment cannot cover two. Explained in research.md (R7).
 */
export function commentableSections(review: Review, path: string, side: Side): NumberedLine[][] {
  return (review.hunks.get(path) ?? [])
    .map((hunk) => linesOnSide(hunk, side))
    .filter((lines) => lines.length > 0);
}

/** The text of the lines, or undefined if GitHub would not accept a comment there. */
export function findLineText(review: Review, location: CommentLocation): string | undefined {
  const { path, side, startLine, line } = location;
  for (const section of commentableSections(review, path, side)) {
    // Line numbers have no gaps within a section.
    const found = section.filter(
      (candidate) => candidate.line >= startLine && candidate.line <= line,
    );
    if (found.length === line - startLine + 1) return joinLines(found);
  }
  return undefined;
}

export const joinLines = (lines: NumberedLine[]): string =>
  lines.map(({ text }) => text).join('\n');

function linesOnSide({ rows }: DiffHunk, side: Side): NumberedLine[] {
  return rows.flatMap((row) => {
    if (row.type === 'context') {
      return [
        { line: side === 'before' ? row.oldLine : row.newLine, text: withoutReturn(row.text) },
      ];
    }
    const { type, line, text } = row.block.lines[row.position - 1]!;
    return (type === 'removed') === (side === 'before')
      ? [{ line, text: withoutReturn(text) }]
      : [];
  });
}

const withoutReturn = (text: string): string => text.replace(/\r$/, '');
