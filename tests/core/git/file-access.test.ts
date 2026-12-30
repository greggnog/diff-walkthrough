import { rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { createLookupTools } from '../../../src/core/agent/lookup-tools.ts';
import {
  readCommit,
  readUncommitted,
  withExcludedFiles,
  type Review,
} from '../../../src/core/git/change-set.ts';
import { createFileAccess } from '../../../src/core/git/file-access.ts';
import { createGit } from '../../../src/core/git/run-git.ts';
import { commitAll, emptyRepo, git, write } from '../../fixtures/sample-repo.ts';

async function open(repoRoot: string, excluded: string[] = []) {
  return openReview(await readUncommitted({ git: createGit(repoRoot), repoRoot }), excluded);
}

async function openReview(all: Review, excluded: string[] = []) {
  const runGit = createGit(all.changeSet.repoRoot);
  const review = withExcludedFiles(all, new Set(excluded));
  const files = await createFileAccess(runGit, review);
  const tools = new Map(createLookupTools(files).map((tool) => [tool.name, tool]));
  const call = async (name: string, input: unknown) => tools.get(name)!.handler(input);
  return {
    readFile: (path: string, version = 'after', more = {}) =>
      call('read_file', { path, version, ...more }),
    search: (text: string, pathPrefix?: string) => call('search_code', { text, pathPrefix }),
  };
}

function repoWithChanges(): string {
  const repo = emptyRepo();
  const long = Array.from({ length: 15 }, (_, index) => `shared ${index}`).join('\n');
  write(repo, {
    '.gitignore': '.env\n',
    'kept.txt': 'needle kept\n',
    'changed.txt': 'needle old\n',
    'deleted.txt': 'needle deleted\n',
    'old-name.txt': long,
    'lib/other.txt': 'needle other\n',
  });
  commitAll(repo, 'Start');
  rmSync(join(repo, 'deleted.txt'));
  rmSync(join(repo, 'old-name.txt'));
  write(repo, {
    '.env': 'needle SECRET\n',
    'changed.txt': 'needle new\n',
    'new-name.txt': long + '\nneedle renamed',
    'untracked.txt': 'needle untracked\n',
  });
  git(repo, 'add', 'new-name.txt', 'old-name.txt');
  return repo;
}

describe('read_file', () => {
  test('reads each version, including deleted and renamed files', async () => {
    const { readFile } = await open(repoWithChanges());
    expect(await readFile('changed.txt', 'before')).toEqual({
      text: '1: needle old',
      isError: false,
    });
    expect((await readFile('changed.txt')).text).toBe('1: needle new');
    expect((await readFile('kept.txt')).text).toBe('1: needle kept');
    expect((await readFile('untracked.txt')).text).toBe('1: needle untracked');
    expect((await readFile('deleted.txt', 'before')).text).toBe('1: needle deleted');
    expect((await readFile('old-name.txt', 'before')).text).toContain('1: shared 0');
    expect((await readFile('deleted.txt')).isError).toBe(true);
    expect((await readFile('untracked.txt', 'before')).isError).toBe(true);
  });

  test('gives the same answer for everything that is off limits', async () => {
    const repo = repoWithChanges();
    const { readFile } = await open(repo, ['changed.txt', 'new-name.txt']);
    const offLimits = [
      '.env',
      './.env',
      'missing.txt',
      'changed.txt',
      '../outside.txt',
      'lib/../.env',
      join(repo, '.env'),
      join(repo, 'kept.txt'),
      '.git/config',
      'lib',
      'new-name.txt',
      'old-name.txt',
    ];
    for (const path of offLimits) {
      for (const version of ['before', 'after']) {
        expect(await readFile(path, version)).toEqual({
          text: `${path} is not available.`,
          isError: true,
        });
      }
    }
  });

  test('keeps showing changed files as they were when the review started', async () => {
    const repo = repoWithChanges();
    const { readFile, search } = await open(repo);
    write(repo, { 'changed.txt': 'needle edited later\n' });
    expect((await readFile('changed.txt')).text).toBe('1: needle new');
    expect((await search('edited later')).text).toBe('No matches.');
  });

  test('does not follow links out of the repository, or to ignored files', async (context) => {
    const outside = emptyRepo();
    write(outside, { 'private/secret.txt': 'secret\n' });
    const repo = repoWithChanges();
    try {
      // Folder links ("junctions") work on Windows without special rights. File links may not.
      symlinkSync(join(outside, 'private'), join(repo, 'folder-link'), 'junction');
      symlinkSync(join(outside, 'private', 'secret.txt'), join(repo, 'file-link.txt'), 'file');
      symlinkSync(join(repo, '.env'), join(repo, 'env-link.txt'), 'file');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
      await context.annotate(
        'File links need Developer Mode on Windows, so only a folder link was tested',
      );
    }
    const { readFile, search } = await open(repo);
    for (const path of ['folder-link/secret.txt', 'folder-link', 'file-link.txt', 'env-link.txt']) {
      expect((await readFile(path)).text).toBe(`${path} is not available.`);
    }
    expect((await search('secret')).text).toBe('No matches.');
    expect((await search('SECRET')).text).toBe('No matches.');
  });

  test('returns at most 400 lines at a time, and says so', async () => {
    const repo = emptyRepo();
    write(repo, { 'long.txt': Array.from({ length: 1000 }, (_, i) => `line ${i + 1}`).join('\n') });
    commitAll(repo, 'Start');
    const { readFile } = await open(repo);
    const first = (await readFile('long.txt')).text.split('\n');
    expect(first).toHaveLength(401);
    expect(first[0]).toBe('1: line 1');
    expect(first.at(-1)).toContain('Lines 401 to 1000 are not shown');
    const part = await readFile('long.txt', 'after', { startLine: 999, endLine: 5000 });
    expect(part.text).toBe('999: line 999\n1000: line 1000');
    expect((await readFile('long.txt', 'after', { startLine: 1001 })).isError).toBe(true);
  });
});

describe('search_code', () => {
  test('finds exact text in available files only', async () => {
    const { search } = await open(repoWithChanges(), ['untracked.txt']);
    const found = (await search('needle')).text.split('\n').sort();
    expect(found).toEqual([
      'changed.txt:1: needle new',
      'kept.txt:1: needle kept',
      'lib/other.txt:1: needle other',
      'new-name.txt:16: needle renamed',
    ]);
    expect((await search('needle', 'lib/')).text).toBe('lib/other.txt:1: needle other');
    expect((await search('needle', '../')).text).toBe('No matches.');
    expect((await search('n.edle')).text).toBe('No matches.');
  });

  test('treats text and folders as plain values, never as options', async () => {
    const { search } = await open(repoWithChanges());
    expect((await search('--open-files-in-pager=calc')).text).toBe('No matches.');
    expect((await search('needle', '--no-index')).text).toBe('No matches.');
    expect((await search('needle', ':(glob)**')).text).toBe('No matches.');
    expect((await search('two\nlines')).isError).toBe(true);
  });

  test('returns at most 50 matches, and says so', async () => {
    const repo = emptyRepo();
    write(repo, { 'many.txt': 'needle\n'.repeat(60) });
    commitAll(repo, 'Start');
    const { search } = await open(repo);
    const found = (await search('needle')).text.split('\n');
    expect(found).toHaveLength(51);
    expect(found.at(-1)).toContain('first 50');
  });
});

describe('a reviewed commit', () => {
  async function setUp(excluded: string[] = []) {
    const repo = repoWithChanges();
    commitAll(repo, 'Change');
    const sha = git(repo, 'rev-parse', 'HEAD').trim();
    // Everything after this commit must be invisible.
    write(repo, { 'kept.txt': 'needle later\n', 'later.txt': 'needle later\n' });
    commitAll(repo, 'Later');
    write(repo, { 'lib/other.txt': 'needle unsaved\n' });
    return openReview(await readCommit({ git: createGit(repo), repoRoot: repo }, sha), excluded);
  }

  test('is read instead of the working folder', async () => {
    const { readFile } = await setUp();
    expect((await readFile('kept.txt')).text).toBe('1: needle kept');
    expect((await readFile('lib/other.txt')).text).toBe('1: needle other');
    expect((await readFile('changed.txt')).text).toBe('1: needle new');
    expect((await readFile('changed.txt', 'before')).text).toBe('1: needle old');
    for (const path of ['later.txt', '.env', '../outside.txt']) {
      expect((await readFile(path)).isError).toBe(true);
    }
  });

  test('is searched instead of the working folder, without the files left out', async () => {
    const { search } = await setUp(['untracked.txt']);
    expect((await search('needle')).text.split('\n').sort()).toEqual([
      'changed.txt:1: needle new',
      'kept.txt:1: needle kept',
      'lib/other.txt:1: needle other',
      'new-name.txt:16: needle renamed',
    ]);
    expect((await search('needle', 'lib')).text).toBe('lib/other.txt:1: needle other');
    expect((await search('--untracked')).text).toBe('No matches.');
  });
});
