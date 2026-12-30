import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, onTestFinished, test } from 'vitest';
import type { Review } from '../../../src/core/git/change-set.ts';
import { WalkthroughStore } from '../../../src/core/store/walkthrough-store.ts';
import type { ChangeBlock, Walkthrough } from '../../../src/core/walkthrough/model.ts';
import { changeSet } from '../../fixtures/changes.ts';

const tree = 'a'.repeat(40);
const SECRET = 'TOKEN=very-secret';
const newId = (digit: number) => `00000000-0000-4000-8000-00000000000${digit}`;

const secretBlock: ChangeBlock = {
  id: 'C9',
  hash: 'hash-of-secret',
  lines: [{ type: 'added', line: 1, text: SECRET }],
};
const reviewed = {
  ...changeSet,
  files: [
    ...changeSet.files,
    {
      oldPath: null,
      newPath: 'secrets.txt',
      kind: 'added' as const,
      status: { state: 'excluded' as const, reason: 'by developer' as const },
      blocks: [secretBlock],
    },
  ],
};
const uploadBlock = reviewed.files[0]!.blocks[0]!;
const review: Review = {
  changeSet: reviewed,
  baseTree: tree,
  headCommit: 'b'.repeat(40),
  hunks: new Map([
    [
      'src/upload.ts',
      [
        {
          header: '@@ -4,2 +4,2 @@',
          rows: [
            { type: 'context', oldLine: 4, newLine: 4, text: 'for (;;) {' },
            { type: 'change', block: uploadBlock, position: 1 },
            { type: 'change', block: uploadBlock, position: 2 },
          ],
        },
      ],
    ],
    [
      'secrets.txt',
      [{ header: '@@ -0,0 +1 @@', rows: [{ type: 'change', block: secretBlock, position: 1 }] }],
    ],
  ]),
  contents: new Map([
    ['src/upload.ts', 'the whole file\n'],
    ['secrets.txt', SECRET],
  ]),
};
const saved = (id = newId(1), more: Partial<Walkthrough> = {}) => ({
  review,
  walkthrough: {
    formatVersion: 1 as const,
    id,
    createdAt: '2026-01-01T10:00:00.000Z',
    changeSet: reviewed,
    background: { prompts: [] },
    agent: { kind: 'claude-code' as const, model: 'Claude Code' },
    state: 'complete' as const,
    overview: { purpose: 'Retries.', orderReason: 'Order.' },
    steps: [{ id: 's1', title: 'All', refs: [{ blockId: 'C1' }], status: 'failed' as const }],
    uncovered: [{ blockId: 'C9', reason: 'excluded' as const }],
    progress: { visited: ['s1'], current: 's1' },
    ...more,
  },
});

let folder: string;
let store: WalkthroughStore;
beforeEach(() => {
  const parent = mkdtempSync(join(tmpdir(), 'diff-walkthrough-store-'));
  onTestFinished(() => rmSync(parent, { recursive: true, force: true }));
  // The folder does not exist before the first save.
  folder = join(parent, 'saved');
  store = new WalkthroughStore(folder);
});
const pathOf = (id: string) => join(folder, `${id}.json`);

test('gives back what was saved', async () => {
  await store.save(saved());
  const { walkthrough, review: loaded } = await store.load(newId(1));
  expect(walkthrough.progress).toEqual({ visited: ['s1'], current: 's1' });
  expect(walkthrough.steps).toEqual(saved().walkthrough.steps);
  expect(loaded.headCommit).toBe(review.headCommit);
  expect(loaded.hunks.get('src/upload.ts')).toEqual(review.hunks.get('src/upload.ts'));
  expect(loaded.contents.get('src/upload.ts')).toBe('the whole file\n');
  expect(loaded.changeSet.files.slice(0, 2)).toEqual(reviewed.files.slice(0, 2));
});

test('does not save the content of files that were left out', async () => {
  await store.save(saved());
  const text = readFileSync(pathOf(newId(1)), 'utf8');
  expect(text).not.toContain('very-secret');
  expect(text).not.toContain('hash-of-secret');
  const file = (await store.load(newId(1))).walkthrough.changeSet.files.at(-1);
  expect(file?.newPath).toBe('secrets.txt');
  expect(file?.blocks[0]?.lines).toHaveLength(1);
});

test('saves only what the format describes, so no credentials can slip in', async () => {
  await store.save(saved());
  const file = JSON.parse(readFileSync(pathOf(newId(1)), 'utf8')) as Record<string, object>;
  expect(Object.keys(file)).toEqual(['walkthrough', 'code']);
  expect(Object.keys(file.code!).sort()).toEqual(['baseTree', 'contents', 'headCommit', 'hunks']);
  expect((file.walkthrough as Walkthrough).agent).toEqual({
    kind: 'claude-code',
    model: 'Claude Code',
  });
});

test('lists the newest first', async () => {
  expect(await store.list()).toEqual({ walkthroughs: [], unreadable: 0 });
  await store.save(saved(newId(1)));
  await store.save(saved(newId(2), { createdAt: '2026-01-02T10:00:00.000Z' }));
  const { walkthroughs } = await store.list();
  expect(walkthroughs.map(({ id }) => id)).toEqual([newId(2), newId(1)]);
  expect(walkthroughs[0]).toMatchObject({ steps: 1, visited: 1, agent: 'Claude Code' });
});

test('updates progress, but does not bring back a deleted walkthrough', async () => {
  await store.save(saved());
  const progress = { visited: [] };
  await store.update(saved(newId(1), { progress }));
  expect((await store.load(newId(1))).walkthrough.progress).toEqual(progress);
  await Promise.all([store.delete(newId(1)), store.update(saved())]);
  expect(readdirSync(folder)).toEqual([]);
  await expect(store.load(newId(1))).rejects.toThrow('could not be opened');
});

test('refuses incomplete walkthroughs', async () => {
  await expect(store.save(saved(newId(1), { state: 'incomplete' }))).rejects.toThrow();
  expect(await store.list()).toEqual({ walkthroughs: [], unreadable: 0 });
});

test('explains damaged files and newer versions, and still lists the others', async () => {
  await store.save(saved(newId(1)));
  await store.save(saved(newId(2)));
  await store.save(saved(newId(3)));
  await store.save(saved(newId(4)));
  const change = (id: string, edit: (text: string) => string) =>
    writeFileSync(pathOf(id), edit(readFileSync(pathOf(id), 'utf8')));
  change(newId(2), (text) => text.slice(0, 200));
  change(newId(3), (text) => text.replace('"formatVersion":1', '"formatVersion":2'));
  change(newId(4), (text) => text.replace(tree, '--output=file'));
  await expect(store.load(newId(2))).rejects.toThrow('damaged');
  await expect(store.load(newId(3))).rejects.toThrow('newer version');
  await expect(store.load(newId(4))).rejects.toThrow('damaged');
  const list = await store.list();
  expect(list.walkthroughs.map(({ id }) => id)).toEqual([newId(1)]);
  expect(list.unreadable).toBe(3);
});

test('refuses a file whose steps refer to missing code', async () => {
  await store.save(saved());
  const text = readFileSync(pathOf(newId(1)), 'utf8');
  writeFileSync(
    pathOf(newId(1)),
    text.replace('"refs":[{"blockId":"C1"', '"refs":[{"blockId":"C77"'),
  );
  await expect(store.load(newId(1))).rejects.toThrow('damaged');
});

test('ignores an interrupted save, and keeps the version before it', async () => {
  await store.save(saved());
  writeFileSync(`${pathOf(newId(1))}.tmp`, '{"walkthrough":');
  expect((await store.list()).walkthroughs).toHaveLength(1);
  expect((await store.load(newId(1))).walkthrough.id).toBe(newId(1));
  await store.delete(newId(1));
  expect(readdirSync(folder)).toEqual([]);
});

test('deletes everything, including damaged files', async () => {
  await store.deleteAll();
  await store.save(saved());
  writeFileSync(pathOf(newId(2)), 'damaged');
  await store.deleteAll();
  expect(await store.list()).toEqual({ walkthroughs: [], unreadable: 0 });
});

test('says what to do when it cannot save', async () => {
  writeFileSync(folder, 'a file where the folder should be');
  await expect(store.save(saved())).rejects.toMatchObject({
    message: 'The walkthrough could not be saved.',
    whatToDo: expect.stringContaining('free space') as string,
  });
});

test('accepts only its own IDs as file names', async () => {
  await expect(store.load('../../outside')).rejects.toThrow();
  await expect(store.delete('../../outside')).rejects.toThrow();
});

test('opens a large walkthrough well within 2 seconds', async () => {
  const lines = Array.from({ length: 10_000 }, (_, i) => ({
    type: 'added' as const,
    line: i + 1,
    text: `const value${i} = compute(${i}, 'some text to make it a usual length');`,
  }));
  const file = { ...reviewed.files[1]!, blocks: [{ id: 'C1', hash: 'h', lines }] };
  const large = { ...reviewed, files: [file] };
  const contents = new Map([['src/retry.ts', lines.map(({ text }) => text).join('\n')]]);
  const { walkthrough } = saved(newId(1), { changeSet: large, uncovered: [] });
  await store.save({ walkthrough, review: { ...review, changeSet: large, contents } });
  const started = performance.now();
  await store.load(newId(1));
  expect(performance.now() - started).toBeLessThan(1000);
});
