import { describe, expect, test } from 'vitest';
import type { Review } from '../../../src/core/git/change-set.ts';
import type { DiffHunk, DiffRow } from '../../../src/core/git/parse-diff.ts';
import {
  draftsDeletedWith,
  withoutWalkthrough,
} from '../../../src/core/pull-request-review/kept-drafts.ts';
import { findLineText } from '../../../src/core/pull-request-review/locations.ts';
import {
  draftCommentSchema,
  isSamePullRequest,
  type CommentLocation,
  type DraftComment,
} from '../../../src/core/pull-request-review/model.ts';
import { placeDraft } from '../../../src/core/pull-request-review/move-drafts.ts';
import type { ChangeBlock, ChangedFile } from '../../../src/core/walkthrough/model.ts';

const [OLD, NEW] = ['a'.repeat(40), 'b'.repeat(40)];

interface FileOptions {
  oldPath?: string;
  newPath?: string | null;
}

/** A review of one file, from the sections of its diff. */
function reviewOf(sections: string[], head = OLD, options: FileOptions = {}): Review {
  const { oldPath = 'a.ts', newPath = 'a.ts' } = options;
  const blocks: ChangeBlock[] = [];
  const hunks = sections.map((section): DiffHunk => {
    const [header, ...lines] = section.split('\n');
    const [, old, now] = /-(\d+)\S* \+(\d+)/.exec(header!)!;
    let [oldLine, newLine] = [Number(old), Number(now)];
    const rows = lines.map((line): DiffRow => {
      const text = line.slice(1);
      if (line.startsWith(' ')) {
        return { type: 'context', oldLine: oldLine++, newLine: newLine++, text };
      }
      const change = line.startsWith('-')
        ? { type: 'removed' as const, line: oldLine++, text }
        : { type: 'added' as const, line: newLine++, text };
      const block = { id: `C${blocks.length + 1}`, hash: '', lines: [change] };
      blocks.push(block);
      return { type: 'change', block, position: 1 };
    });
    return { header: header!, rows };
  });
  const file: ChangedFile = {
    oldPath,
    newPath,
    kind: newPath === null ? 'deleted' : newPath === oldPath ? 'modified' : 'renamed',
    status: { state: 'included' },
    blocks,
  };
  return {
    changeSet: {
      source: {
        kind: 'pullRequest',
        ...{ owner: 'octo', repo: 'uploads', number: 7 },
        mergeBase: 'c'.repeat(40),
        head,
      },
      repoRoot: '',
      files: [file],
      commits: [],
      fingerprint: '',
    },
    baseTree: 'd'.repeat(40),
    hunks: new Map([[newPath ?? oldPath, hunks]]),
    contents: new Map(),
  };
}

const first = '@@ -1,3 +1,4 @@\n one\n-two\n+TWO\n+extra\n three';
const second = '@@ -20,2 +21,3 @@\n twenty\n+inserted\n end';
const at = (startLine: number, line = startLine, more: Partial<CommentLocation> = {}) => ({
  path: 'a.ts',
  side: 'after' as const,
  startLine,
  line,
  ...more,
});

describe('a comment is accepted', () => {
  const review = reviewOf([first, second]);

  test('on changed lines and the lines around them', () => {
    expect(findLineText(review, at(2))).toBe('TWO');
    expect(findLineText(review, at(1, 4))).toBe('one\nTWO\nextra\nthree');
    expect(findLineText(review, at(22))).toBe('inserted');
  });

  test('on removed lines, with old line numbers', () => {
    expect(findLineText(review, at(2, 2, { side: 'before' }))).toBe('two');
    expect(findLineText(review, at(1, 3, { side: 'before' }))).toBe('one\ntwo\nthree');
  });

  test('but not elsewhere, or across two sections', () => {
    expect(findLineText(review, at(10))).toBeUndefined();
    expect(findLineText(review, at(4, 21))).toBeUndefined();
    expect(findLineText(review, at(3, 5))).toBeUndefined();
    expect(findLineText(review, at(2, 2, { path: 'other.ts' }))).toBeUndefined();
  });

  test('on a deleted file, under its old path', () => {
    const deleted = reviewOf(['@@ -1 +0,0 @@\n-gone'], OLD, { newPath: null });
    expect(findLineText(deleted, at(1, 1, { side: 'before' }))).toBe('gone');
    expect(findLineText(deleted, at(1))).toBeUndefined();
  });
});

const draft = (location: CommentLocation, lineText: string): DraftComment => ({
  id: '00000000-0000-4000-8000-000000000001',
  ...{ owner: 'octo', repo: 'uploads', number: 7 },
  head: OLD,
  location,
  lineText,
  body: 'Why?',
  updatedAt: '2026-01-03T10:00:00.000Z',
});

describe('a draft', () => {
  test('stays where it is in the same version, even if its text is repeated', () => {
    const review = reviewOf(['@@ -1,0 +1,2 @@\n+same\n+same']);
    expect(placeDraft(draft(at(2), 'same'), review)).toEqual(at(2));
    expect(placeDraft(draft(at(2), 'different'), review)).toBeUndefined();
  });

  test('follows its lines to a new version', () => {
    const moved = reviewOf(['@@ -5,3 +7,4 @@\n one\n-two\n+TWO\n+extra\n three'], NEW);
    expect(placeDraft(draft(at(2, 3), 'TWO\nextra'), moved)).toEqual(at(8, 9));
    const removed = draft(at(2, 2, { side: 'before' }), 'two');
    expect(placeDraft(removed, moved)).toEqual(at(6, 6, { side: 'before' }));
  });

  test('follows a renamed file', () => {
    const renamed = reviewOf([first], NEW, { newPath: 'b.ts' });
    expect(placeDraft(draft(at(2), 'TWO'), renamed)).toEqual(at(2, 2, { path: 'b.ts' }));
  });

  test('is not guessed when its lines changed, are repeated, or are in two sections', () => {
    const place = (sections: string[], text: string, location = at(2)) =>
      placeDraft(draft(location, text), reviewOf(sections, NEW));
    expect(place(['@@ -1,0 +1 @@\n+Two'], 'TWO')).toBeUndefined();
    expect(place(['@@ -1,0 +1,2 @@\n+TWO\n+TWO'], 'TWO')).toBeUndefined();
    const split = ['@@ -1,0 +1 @@\n+a', '@@ -9,0 +11 @@\n+b'];
    expect(place(split, 'a\nb', at(1, 2))).toBeUndefined();
    expect(place([first], 'TWO', at(2, 2, { path: 'gone.ts' }))).toBeUndefined();
  });

  test('needs text, and a last line that is not before the first', () => {
    const valid = draft(at(2), 'TWO');
    expect(draftCommentSchema.safeParse(valid).success).toBe(true);
    for (const wrong of [
      { body: ' \n' },
      { body: 'x'.repeat(65_537) },
      { location: at(3, 2) },
      { id: '../secrets' },
      { head: '--all' },
    ]) {
      expect(draftCommentSchema.safeParse({ ...valid, ...wrong }).success).toBe(false);
    }
  });

  test('belongs to its pull request, whatever the case of the names', () => {
    const own = { owner: 'octo', repo: 'uploads', number: 7 };
    expect(isSamePullRequest(own, { ...own, owner: 'Octo' })).toBe(true);
    expect(isSamePullRequest(own, { ...own, number: 8 })).toBe(false);
  });
});

describe('drafts and saved walkthroughs', () => {
  const source = (number: number) => ({
    ...{ kind: 'pullRequest' as const, owner: 'octo', repo: 'uploads', number },
    ...{ mergeBase: OLD, head: OLD },
  });
  const seven = draft(at(2), 'TWO');
  const eight = { ...seven, number: 8, updatedAt: '2026-01-03T11:00:00.000Z' };

  test('are listed on their own only without a walkthrough', () => {
    const saved = [
      { id: 'w', source: source(7) },
      { id: 'u', source: { kind: 'uncommitted' as const } },
    ];
    expect(
      withoutWalkthrough(saved, [seven, { ...eight, updatedAt: seven.updatedAt }, eight]),
    ).toEqual([
      {
        pullRequest: { owner: 'octo', repo: 'uploads', number: 8 },
        updatedAt: eight.updatedAt,
        drafts: [{ ...eight, updatedAt: seven.updatedAt }, eight],
      },
    ]);
  });

  test('are deleted only with the last walkthrough of their pull request', () => {
    const saved = [
      { id: 'a', source: source(7) },
      { id: 'b', source: source(7) },
      { id: 'c', source: source(8) },
    ];
    expect(draftsDeletedWith('a', saved, [seven, eight])).toEqual([]);
    expect(draftsDeletedWith('a', saved.slice(0, 1), [seven, eight])).toEqual([seven]);
    expect(draftsDeletedWith('c', saved, [seven, eight])).toEqual([eight]);
  });
});
