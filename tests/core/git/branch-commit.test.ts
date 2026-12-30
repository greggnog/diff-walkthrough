import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { readBranch, readCommit, type Review } from '../../../src/core/git/change-set.ts';
import { listBranches, listCommits, suggestBase } from '../../../src/core/git/refs.ts';
import { createGit } from '../../../src/core/git/run-git.ts';
import { changeSetSchema, filePath } from '../../../src/core/walkthrough/model.ts';
import { commitAll, emptyRepo, git, sampleRepo, write } from '../../fixtures/sample-repo.ts';

const branch = (repoRoot: string, head: string, base = 'refs/heads/main') =>
  readBranch({ git: createGit(repoRoot), repoRoot }, { base, head });
const commit = (repoRoot: string, name: string) =>
  readCommit({ git: createGit(repoRoot), repoRoot }, name);
const paths = ({ changeSet }: Review) => changeSet.files.map(filePath);
const messages = ({ changeSet }: Review) => changeSet.commits.map(({ message }) => message);
const id = (repo: string, name: string) => git(repo, 'rev-parse', name).trim();

describe('a branch', () => {
  test('contains only its changes since it split from its base, and is not checked out', async () => {
    const repo = sampleRepo();
    const state = () => [
      git(repo, 'status', '--porcelain', '--branch'),
      git(repo, 'ls-files', '--stage', '--debug'),
      git(repo, 'for-each-ref'),
    ];
    const before = state();
    const review = await branch(repo, 'refs/heads/feature');
    expect(state()).toEqual(before);

    // The base has moved on since: CHANGELOG.md is only on main.
    expect(paths(review)).toEqual(['README.md', 'src/limit.ts']);
    expect(messages(review)).toEqual([
      'Limit uploads to 100 files\n\nThe server rejects larger batches.',
    ]);
    expect(review.changeSet.source).toEqual({
      kind: 'branch',
      base: 'refs/heads/main',
      head: 'refs/heads/feature',
      mergeBase: id(repo, 'main~1'),
    });
    expect(review.contents.get('src/limit.ts')).toBe('export const MAX_FILES = 100;\n');
    expect(changeSetSchema.parse(review.changeSet)).toEqual(review.changeSet);
  });

  test('uses the base that was chosen', async () => {
    const repo = sampleRepo();
    git(repo, 'branch', 'other', 'feature');
    expect(paths(await branch(repo, 'refs/heads/feature', 'refs/heads/other'))).toEqual([]);
  });

  test('leaves out work that was merged into it from the base', async () => {
    const repo = emptyRepo();
    write(repo, { 'a.txt': 'a\n' });
    commitAll(repo, 'Start');
    git(repo, 'switch', '--quiet', '--create', 'feature');
    write(repo, { 'b.txt': 'b\n' });
    commitAll(repo, 'Own work');
    git(repo, 'switch', '--quiet', 'main');
    write(repo, { 'c.txt': 'c\n' });
    commitAll(repo, 'Work of others');
    git(repo, 'switch', '--quiet', 'feature');
    git(repo, 'merge', '--quiet', '--no-edit', 'main');
    const review = await branch(repo, 'refs/heads/feature');
    expect(paths(review)).toEqual(['b.txt']);
    expect(messages(review)[0]).toBe('Own work');
    expect(messages(review)).not.toContain('Work of others');
  });

  test('is not confused with a tag of the same name', async () => {
    const repo = sampleRepo();
    git(repo, 'tag', 'feature', 'main');
    expect(paths(await branch(repo, 'refs/heads/feature'))).toHaveLength(2);
  });

  test('without shared history is refused with an explanation', async () => {
    const repo = sampleRepo();
    git(repo, 'stash', '--quiet', '--include-untracked');
    git(repo, 'switch', '--quiet', '--orphan', 'unrelated');
    write(repo, { 'x.txt': 'x\n' });
    commitAll(repo, 'Unrelated');
    await expect(branch(repo, 'refs/heads/unrelated')).rejects.toThrow('no shared history');
    await expect(branch(repo, 'refs/heads/missing')).rejects.toThrow('was not found');
  });
});

describe('a commit', () => {
  test('contains only its own changes', async () => {
    const repo = sampleRepo();
    const review = await commit(repo, 'main');
    expect(paths(review)).toEqual(['CHANGELOG.md']);
    expect(messages(review)).toEqual(['Start a change log']);
    expect(review.changeSet.source).toEqual({
      kind: 'commit',
      sha: id(repo, 'main'),
      parent: id(repo, 'main~1'),
      isMerge: false,
    });
  });

  test('can be the first one', async () => {
    const repo = sampleRepo();
    const review = await commit(repo, id(repo, 'main~1').slice(0, 10));
    expect(review.changeSet.source).toMatchObject({ parent: null });
    expect(review.changeSet.files.every((file) => file.kind === 'added')).toBe(true);
    expect(paths(review)).toContain('src/upload.ts');
  });

  test('that merges is compared with the branch it was merged into', async () => {
    const repo = sampleRepo();
    git(repo, 'stash', '--quiet', '--include-untracked');
    git(repo, 'merge', '--quiet', '--no-edit', 'feature');
    const review = await commit(repo, 'HEAD');
    expect(review.changeSet.source).toMatchObject({ isMerge: true });
    expect(paths(review)).toEqual(['README.md', 'src/limit.ts']);
    expect(review.changeSet.commits).toHaveLength(1);
  });

  test('without its parent is refused, instead of showing every file as new', async () => {
    const copy = join(emptyRepo(), 'copy');
    const url = `file:///${sampleRepo().replaceAll('\\', '/').replace(/^\//, '')}`;
    execFileSync('git', ['clone', '--quiet', '--depth=1', url, copy], { stdio: 'ignore' });
    await expect(commit(copy, 'HEAD')).rejects.toThrow('not in this copy');
  });

  test.each(['--all', '--output=x', '-n1', '', 'missing', 'main:README.md', 'main..feature'])(
    '"%s" is refused',
    async (name) => {
      await expect(commit(sampleRepo(), name)).rejects.toThrow('was not found');
    },
  );
});

describe('lists', () => {
  test('of branches start with the current one, and handle names that look like options', async () => {
    const repo = sampleRepo();
    git(repo, 'update-ref', 'refs/heads/--all', 'feature');
    const listed = await listBranches(createGit(repo));
    expect(listed.branches[0]).toMatchObject({
      ref: 'refs/heads/main',
      isCurrent: true,
      subject: 'Start a change log',
    });
    expect(listed.branches.map(({ ref }) => ref)).toContain('refs/heads/--all');
    expect(paths(await branch(repo, 'refs/heads/--all'))).toHaveLength(2);
  });

  test('of commits are newest first', async () => {
    const commits = await listCommits(createGit(sampleRepo()));
    expect(commits.map(({ subject }) => subject)).toEqual(['Start a change log', 'Add uploads']);
    expect(commits[0]).toMatchObject({ author: 'Sample Author' });
  });
});

describe('the suggested base', () => {
  test('is the main branch, but never the branch itself', async () => {
    const listed = await listBranches(createGit(sampleRepo()));
    expect(suggestBase(listed, 'refs/heads/feature')).toBe('refs/heads/main');
    expect(suggestBase(listed, 'refs/heads/main')).toBeUndefined();
  });

  test("prefers the remote's own main branch", async () => {
    const repo = sampleRepo();
    for (const name of ['origin/main', 'origin/trunk']) {
      git(repo, 'update-ref', `refs/remotes/${name}`, 'main');
    }
    const suggest = async () =>
      suggestBase(await listBranches(createGit(repo)), 'refs/heads/feature');
    expect(await suggest()).toBe('refs/remotes/origin/main');
    git(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
    expect(await suggest()).toBe('refs/remotes/origin/trunk');
  });
});
