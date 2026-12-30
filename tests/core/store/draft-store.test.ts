import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, onTestFinished, test } from 'vitest';
import type { DraftComment } from '../../../src/core/pull-request-review/model.ts';
import { DraftStore } from '../../../src/core/store/draft-store.ts';

const own = { owner: 'octo', repo: 'uploads', number: 7 };
const newId = (digit: number) => `00000000-0000-4000-8000-00000000000${digit}`;
const draft = (digit: number, more: Partial<DraftComment> = {}): DraftComment => ({
  id: newId(digit),
  ...own,
  head: 'a'.repeat(40),
  location: { path: 'src/a.ts', side: 'after', startLine: 1, line: 2 },
  lineText: 'one\ntwo',
  body: `Comment ${digit}`,
  updatedAt: `2026-01-03T10:00:0${digit}.000Z`,
  ...more,
});

let parent: string;
let folder: string;
let store: DraftStore;

beforeEach(() => {
  parent = mkdtempSync(join(tmpdir(), 'diff-walkthrough-drafts-'));
  folder = join(parent, 'drafts');
  store = new DraftStore(folder);
  onTestFinished(() => rmSync(parent, { recursive: true, force: true }));
});

const bodies = async (from = store) => (await from.list(own)).drafts.map(({ body }) => body);

test('keeps drafts for each pull request', async () => {
  expect(await store.list()).toEqual({ drafts: [], unreadable: 0 });
  await store.add(draft(2));
  await store.add(draft(1));
  await store.add(draft(3, { number: 8 }));
  expect((await new DraftStore(folder).list(own)).drafts).toEqual([draft(1), draft(2)]);
  expect((await store.list()).drafts).toHaveLength(3);
});

test('changes and deletes only the chosen draft', async () => {
  await store.add(draft(1));
  await store.add(draft(2));
  await store.update(draft(1, { body: 'Better' }));
  expect(await bodies()).toEqual(['Better', 'Comment 2']);
  await store.delete(newId(1));
  await store.delete(newId(1));
  expect(await bodies()).toEqual(['Comment 2']);
  expect(readdirSync(folder)).toEqual([`${newId(2)}.json`]);
});

test('two windows do not overwrite each other, or bring back a draft that is gone', async () => {
  const other = new DraftStore(folder);
  await Promise.all([store.add(draft(1)), other.add(draft(2))]);
  await Promise.all([
    store.update(draft(1, { body: 'First' })),
    other.update(draft(2, { body: 'Second' })),
  ]);
  expect(await bodies()).toEqual(['First', 'Second']);
  await other.delete(newId(1));
  await expect(store.update(draft(1))).rejects.toThrow('deleted or posted in another window');
  expect(await bodies()).toEqual(['Second']);
});

test('reports damaged files, and keeps them', async () => {
  await store.add(draft(1));
  const damaged = join(folder, `${newId(2)}.json`);
  writeFileSync(damaged, '{"body": "Half a com');
  // A copy under another name would make two drafts change together.
  writeFileSync(join(folder, `${newId(3)}.json`), JSON.stringify(draft(1)));
  writeFileSync(join(folder, 'notes.txt'), 'Not a draft');
  expect(await store.list(own)).toEqual({ drafts: [draft(1)], unreadable: 2 });
  expect(readFileSync(damaged, 'utf8')).toContain('Half a com');
});

test('never uses names from GitHub as file names', async () => {
  await store.add(draft(1, { owner: '..', repo: '../../escape' }));
  expect(readdirSync(folder)).toEqual([`${newId(1)}.json`]);
  expect(readdirSync(parent)).toEqual(['drafts']);
  await expect(store.delete('../secrets')).rejects.toThrow();
});

test('says what to do when saving fails', async () => {
  writeFileSync(folder, 'A file where the folder should be');
  await expect(store.add(draft(1))).rejects.toMatchObject({
    message: 'The draft could not be saved.',
  });
});
