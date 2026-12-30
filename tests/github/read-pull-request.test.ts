import { readdirSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { createLookupTools } from '../../src/core/agent/lookup-tools.ts';
import { withExcludedFiles } from '../../src/core/git/change-set.ts';
import { createFileAccess } from '../../src/core/git/file-access.ts';
import { changeSetSchema, filePath } from '../../src/core/walkthrough/model.ts';
import { countTotals, hasSameTotals } from '../../src/github/read-pull-request.ts';
import { git } from '../fixtures/sample-repo.ts';
import { id } from './local-remote.ts';
import { samplePullRequest as setUp } from './sample-pull-request.ts';
import { link } from './scripted-github.ts';

describe('a pull request', () => {
  test('has only the changes since it split from its base', async () => {
    const { repo, read } = setUp();
    const before = git(repo, 'for-each-ref');
    const { review } = await read();
    const { changeSet } = review;
    // The base has moved on since: CHANGELOG.md is only on main.
    expect(changeSet.files.map(filePath)).toEqual(['README.md', 'src/limit.ts']);
    expect(changeSet.source).toEqual({
      kind: 'pullRequest',
      ...link,
      mergeBase: id(repo, 'main~1'),
      head: id(repo, 'feature'),
    });
    expect(changeSet.pullRequest).toMatchObject({
      title: 'Limit uploads',
      headBranch: 'sam:feature',
      missingCommitMessages: 0,
    });
    expect(changeSet.commits).toHaveLength(1);
    expect(changeSetSchema.parse(changeSet)).toEqual(changeSet);
    expect(git(repo, 'for-each-ref')).toBe(before);
  });

  test('can already be merged', async () => {
    const { read } = setUp({ answer: { state: 'closed', merged: true } });
    const { changeSet } = (await read()).review;
    expect(changeSet.pullRequest?.state).toBe('merged');
    expect(changeSet.files).toHaveLength(2);
  });

  test('keeps the same fingerprint when only its text changes', async () => {
    const { read } = setUp();
    const { review } = await read();
    const renamed = { ...review.changeSet.pullRequest!, title: 'Another title' };
    const { fingerprint } = review.changeSet;
    expect({ ...review.changeSet, pullRequest: renamed }.fingerprint).toBe(fingerprint);
  });

  test('gives the agent unchanged code, but no excluded file', async () => {
    const { download, review } = await setUp().read();
    const chosen = withExcludedFiles(review, new Set(['README.md']));
    const tools = createLookupTools(await createFileAccess(download.git, chosen));
    const call = (name: string, input: unknown) =>
      tools.find((tool) => tool.name === name)!.handler(input);
    const unchanged = { path: 'src/upload.ts', version: 'after' };
    expect((await call('read_file', unchanged)).isError).toBe(false);
    expect((await call('search_code', { text: 'export' })).text).toContain('src/upload.ts');
    expect((await call('read_file', { path: 'README.md', version: 'after' })).isError).toBe(true);
    expect((await call('read_file', { path: '../x', version: 'after' })).isError).toBe(true);
  });

  test('is deleted again if a commit is missing or its ID is not one', async () => {
    const missing = setUp({ mergeBase: 'd'.repeat(40) });
    await expect(missing.read()).rejects.toThrow('could not run "fetch"');
    expect(readdirSync(missing.folder)).toEqual([]);

    const invalid = setUp({ mergeBase: '--upload-pack=x' });
    await expect(invalid.read()).rejects.toThrow('not in the expected form');
    expect(readdirSync(invalid.folder)).toEqual([]);
  });
});

describe('totals', () => {
  test('are compared with those of GitHub', async () => {
    const { files } = (await setUp().read()).review.changeSet;
    const totals = countTotals(files);
    expect(totals.files).toBe(2);
    expect(hasSameTotals(files, totals)).toBe(true);
    expect(hasSameTotals(files, { ...totals, addedLines: totals.addedLines + 1 })).toBe(false);
  });

  test('count a submodule as one line, as GitHub does', () => {
    const file = {
      oldPath: 'lib',
      newPath: 'lib',
      kind: 'submodule' as const,
      status: { state: 'excluded' as const, reason: 'submodule' as const },
      blocks: [],
    };
    expect(countTotals([file])).toEqual({ files: 1, addedLines: 1, removedLines: 1 });
    expect(countTotals([{ ...file, oldPath: null }])).toMatchObject({ removedLines: 0 });
  });
});
