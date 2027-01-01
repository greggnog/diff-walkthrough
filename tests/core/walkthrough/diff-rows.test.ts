import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { readUncommitted } from '../../../src/core/git/change-set.ts';
import { createGit } from '../../../src/core/git/run-git.ts';
import {
  buildFileRows,
  selectStepRows,
  type RowRange,
} from '../../../src/core/walkthrough/diff-rows.ts';
import type { FileDiff } from '../../../src/core/walkthrough/diff-types.ts';
import { filePath, type CodeReference } from '../../../src/core/walkthrough/model.ts';
import { commitAll, emptyRepo, write } from '../../fixtures/sample-repo.ts';

const numbered = (count: number) => Array.from({ length: count }, (_, index) => `${index + 1}`);

async function open(before: Record<string, string>, after: Record<string, string | null>) {
  const repoRoot = emptyRepo();
  write(repoRoot, { ...before, 'unrelated.txt': 'x' });
  commitAll(repoRoot, 'Start');
  for (const [path, content] of Object.entries(after)) {
    if (content === null) rmSync(join(repoRoot, path));
    else write(repoRoot, { [path]: content });
  }
  const review = await readUncommitted({ git: createGit(repoRoot), repoRoot });
  const select = (path: string, refs?: CodeReference[], shown?: RowRange[], full = true) => {
    const file = review.changeSet.files.find((candidate) => filePath(candidate) === path)!;
    const source = full ? review : { ...review, contents: new Map<string, string>() };
    const all = file.blocks.map((block) => ({ blockId: block.id }));
    return selectStepRows(buildFileRows(source, file), refs ?? all, shown);
  };
  return { review, select };
}

const show = (diff: FileDiff) =>
  diff.rows.map((row) => {
    if (row.type === 'gap')
      return `... ${row.place} ${row.canShow ? `${row.from}-${row.to}` : 'unknown'}`;
    const sign = { context: ' ', other: '~', added: '+', removed: '-' }[row.type];
    return `${row.oldLine ?? ''}|${row.newLine ?? ''}${sign}${row.content}`;
  });

describe('rows of a step', () => {
  test('show the changed lines with three lines around them', async () => {
    const lines = numbered(12);
    const { select } = await open(
      { 'a.txt': lines.join('\n') },
      { 'a.txt': lines.with(5, 'six').toSpliced(6, 0, 'extra').join('\n') },
    );
    const diff = select('a.txt');
    expect(show(diff)).toEqual([
      '... start 0-1',
      '3|3 3',
      '4|4 4',
      '5|5 5',
      '6|-6',
      '|6+six',
      '|7+extra',
      '7|8 7',
      '8|9 8',
      '9|10 9',
      '... end 11-13',
    ]);
    expect(diff).toMatchObject({ adds: true, removes: true });
    const more = show(
      select('a.txt', undefined, [
        { from: 0, to: 1 },
        { from: 11, to: 999 },
      ]),
    );
    expect(more).toHaveLength(14);
    expect(more.some((row) => row.startsWith('...'))).toBe(false);
  });

  test('mark lines that belong to another step, and leave out what it removes', async () => {
    const { review, select } = await open(
      { 'a.txt': '1\n2\n3\n4\n' },
      { 'a.txt': 'one\ntwo\n3\nfour\n' },
    );
    const [first, second] = review.changeSet.files[0]!.blocks;
    // The first block is: -1, -2, +one, +two.
    expect(first?.lines).toHaveLength(4);
    const part = [
      { blockId: first!.id, from: 1, to: 1 },
      { blockId: first!.id, from: 3, to: 3 },
    ];
    expect(show(select('a.txt', part))).toEqual(['1|-1', '|1+one', '|2~two', '3|3 3', '|4~four']);
    expect(show(select('a.txt', [{ blockId: second!.id }]))).toEqual([
      '|1~one',
      '|2~two',
      '3|3 3',
      '4|-4',
      '|4+four',
    ]);
  });

  test('show new files and deleted files', async () => {
    const { select } = await open(
      { 'old.txt': 'a\nb\n' },
      { 'old.txt': null, 'new.txt': 'c\nd\n' },
    );
    const removed = select('old.txt');
    expect(show(removed)).toEqual(['1|-a', '2|-b']);
    expect(removed).toMatchObject({ kind: 'deleted', adds: false, removes: true });
    const added = select('new.txt');
    expect(show(added)).toEqual(['|1+c', '|2+d']);
    expect(added).toMatchObject({ kind: 'added', adds: true, removes: false });
  });

  test('keep line numbers right after lines are only added or only removed', async () => {
    const { select } = await open(
      { 'a.txt': numbered(20).join('\n') },
      { 'a.txt': ['new', ...numbered(20).toSpliced(14, 2)].join('\n') },
    );
    expect(show(select('a.txt'))).toEqual([
      '|1+new',
      '1|2 1',
      '2|3 2',
      '3|4 3',
      '... middle 4-11',
      '12|13 12',
      '13|14 13',
      '14|15 14',
      '15|-15',
      '16|-16',
      '17|16 17',
      '18|17 18',
      '19|18 19',
      '... end 20-20',
    ]);
  });

  test('fall back to the diff when the full file is not known', async () => {
    const lines = numbered(20);
    const { select } = await open(
      { 'a.txt': lines.join('\n') },
      { 'a.txt': lines.with(4, 'five').with(15, 'sixteen').join('\n') },
    );
    const rows = show(select('a.txt', undefined, undefined, false));
    expect(rows).toContain('5|-5');
    expect(rows).toContain('|16+sixteen');
    expect(rows.filter((row) => row.includes('unknown'))).toEqual([
      '... middle unknown',
      '... end unknown',
    ]);
  });
});

test('names the function of the next explained line while its start is hidden', async () => {
  const body = numbered(30).map((line) => `  a${line};`);
  const code = (name: string, lines: string[]) => [`function ${name}() {`, ...lines, '}'];
  const file = (lines: string[]) => [...code('first', body), ...code('second', lines)].join('\n');
  const { select } = await open({ 'a.ts': file(body) }, { 'a.ts': file(body.with(19, '  new;')) });
  const names = (shown?: RowRange[]) =>
    select('a.ts', undefined, shown).rows.flatMap((row) =>
      row.type === 'gap' ? [row.within] : [],
    );
  expect(names()).toEqual(['second', undefined]);
  // The function starts at position 32.
  expect(names([{ from: 40, to: 48 }])).toEqual(['second', undefined]);
  expect(names([{ from: 30, to: 48 }])).toEqual([undefined, undefined]);
});
