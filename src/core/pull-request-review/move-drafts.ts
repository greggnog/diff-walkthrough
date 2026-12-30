import type { Review } from '../git/change-set.ts';
import { filePath } from '../walkthrough/model.ts';
import { commentableSections, findLineText, joinLines } from './locations.ts';
import type { CommentLocation, DraftComment } from './model.ts';

/**
 * Where a draft belongs in the version being reviewed, or undefined if that is not certain. After new commits, its
 * lines must appear exactly once in the same file and side. Explained in research.md (R9).
 */
export function placeDraft(draft: DraftComment, review: Review): CommentLocation | undefined {
  const { source, files } = review.changeSet;
  const { location, lineText, head } = draft;
  if (source.kind === 'pullRequest' && source.head === head) {
    return findLineText(review, location) === lineText ? location : undefined;
  }
  const file =
    files.find((candidate) => filePath(candidate) === location.path) ??
    files.find((candidate) => candidate.oldPath === location.path);
  if (!file) return undefined;

  const path = filePath(file);
  const count = location.line - location.startLine + 1;
  const matches = commentableSections(review, path, location.side).flatMap((section) =>
    section.flatMap(({ line }, index) => {
      const lines = section.slice(index, index + count);
      return lines.length === count && joinLines(lines) === lineText ? [line] : [];
    }),
  );
  const [startLine, ...others] = matches;
  if (startLine === undefined || others.length > 0) return undefined;
  return { path, side: location.side, startLine, line: startLine + count - 1 };
}
