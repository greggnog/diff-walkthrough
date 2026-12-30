import { expect, test } from 'vitest';
import { readUncommitted, withExcludedFiles } from '../../../src/core/git/change-set.ts';
import { createGit } from '../../../src/core/git/run-git.ts';
import { filePath, type Step } from '../../../src/core/walkthrough/model.ts';
import { findOutdated } from '../../../src/core/walkthrough/outdated.ts';
import { commitAll, emptyRepo, write } from '../../fixtures/sample-repo.ts';

const lines = Array.from({ length: 20 }, (_, index) => `line ${index}`);
const text = (...edits: [number, string][]) =>
  edits.reduce((result, [index, value]) => result.with(index, value), lines).join('\n');

/** One step for each block, named after its file and position. */
async function setUp() {
  const repoRoot = emptyRepo();
  write(repoRoot, { 'a.txt': text(), 'b.txt': 'b\n', 'skipped.txt': 'x\n' });
  commitAll(repoRoot, 'Start');
  write(repoRoot, {
    'a.txt': text([2, 'first'], [15, 'second']),
    'b.txt': 'changed\n',
    'skipped.txt': 'y\n',
  });
  const read = () => readUncommitted({ git: createGit(repoRoot), repoRoot });
  const { changeSet } = withExcludedFiles(await read(), new Set(['skipped.txt']));
  const steps = changeSet.files.flatMap((file) =>
    file.blocks.map((block, index): Step => ({
      id: `${filePath(file)}:${index + 1}`,
      title: 'Title',
      refs: [{ blockId: block.id }],
      status: 'pending',
    })),
  );
  const check = async () => findOutdated(changeSet, steps, (await read()).changeSet);
  return { repoRoot, check };
}

test('nothing is out of date when nothing changed', async () => {
  const { check } = await setUp();
  expect(await check()).toEqual({ walkthrough: false, steps: [] });
});

test('only steps whose own lines changed are out of date', async () => {
  const { repoRoot, check } = await setUp();
  write(repoRoot, { 'a.txt': text([2, 'first'], [15, 'edited']) });
  expect(await check()).toEqual({ walkthrough: true, steps: ['a.txt:2'] });
});

test('lines that only moved are not out of date, but the walkthrough is', async () => {
  const { repoRoot, check } = await setUp();
  write(repoRoot, { 'a.txt': `new line\n${text([2, 'first'], [15, 'second'])}` });
  expect(await check()).toEqual({ walkthrough: true, steps: [] });
});

test('undone and new changes are noticed, and files that were left out are not', async () => {
  const { repoRoot, check } = await setUp();
  write(repoRoot, { 'skipped.txt': 'z\n' });
  expect(await check()).toEqual({ walkthrough: false, steps: [] });
  write(repoRoot, { 'b.txt': 'b\n' });
  expect(await check()).toEqual({ walkthrough: true, steps: ['b.txt:1'] });
  write(repoRoot, { 'b.txt': 'changed\n', 'c.txt': 'new\n' });
  expect(await check()).toEqual({ walkthrough: true, steps: [] });
});
