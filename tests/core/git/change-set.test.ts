import { rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  countIncludedLines,
  readUncommitted,
  withExcludedFiles,
  type Review,
} from '../../../src/core/git/change-set.ts';
import { createGit, type RunGit } from '../../../src/core/git/run-git.ts';
import {
  changeSetSchema,
  filePath,
  type ChangedFile,
} from '../../../src/core/walkthrough/model.ts';
import { commitAll, emptyRepo, git, sampleRepo, write } from '../../fixtures/sample-repo.ts';

const read = (repoRoot: string) => readUncommitted({ git: createGit(repoRoot), repoRoot });

function find(review: Review, path: string): ChangedFile {
  const file = review.changeSet.files.find((candidate) => filePath(candidate) === path);
  if (!file) throw new Error(`${path} is not in the change set`);
  return file;
}

const lines = (file: ChangedFile) =>
  file.blocks.flatMap((block) =>
    block.lines.map((line) => `${line.type === 'added' ? '+' : '-'}${line.line} ${line.text}`),
  );

describe('uncommitted changes', () => {
  test('reads the sample repository and leaves it untouched', async () => {
    const repo = sampleRepo();
    // This first, because `git status` itself can update the index.
    const before = git(repo, 'status', '--porcelain');
    const index = git(repo, 'ls-files', '--stage', '--debug');
    const review = await read(repo);

    expect(git(repo, 'ls-files', '--stage', '--debug')).toBe(index);
    expect(git(repo, 'status', '--porcelain')).toBe(before);
    expect(changeSetSchema.parse(review.changeSet)).toEqual(review.changeSet);
    expect(
      review.changeSet.files.map((file) => [filePath(file), file.kind, file.status.state]),
    ).toEqual([
      ['package-lock.json', 'modified', 'excluded'],
      ['src/send.ts', 'modified', 'included'],
      ['src/upload.ts', 'modified', 'included'],
      ['src/retry.ts', 'added', 'included'],
    ]);
    expect(find(review, 'package-lock.json').status).toEqual({
      state: 'excluded',
      reason: 'generated',
    });
    expect(lines(find(review, 'src/upload.ts'))).toEqual([
      "+1 import { withRetry } from './retry';",
      '-5     await send(file);',
      '+6     await withRetry(() => send(file), 3);',
    ]);
    expect(review.contents.get('src/upload.ts')).toContain('withRetry');
  });

  test('numbers blocks once across all files', async () => {
    const review = await read(sampleRepo());
    const ids = review.changeSet.files.flatMap((file) => file.blocks.map((block) => block.id));
    expect(ids).toEqual(ids.map((_, index) => `C${index + 1}`));
  });

  test('includes staged, unstaged, and untracked files, but not ignored ones', async () => {
    const repo = emptyRepo();
    write(repo, { '.gitignore': 'secret.txt\n', 'a.txt': 'a\n', 'b.txt': 'b\n' });
    commitAll(repo, 'Start');
    write(repo, { 'a.txt': 'staged\n' });
    git(repo, 'add', 'a.txt');
    write(repo, { 'b.txt': 'unstaged\n', 'c.txt': 'untracked\n', 'secret.txt': 'hidden\n' });
    const review = await read(repo);
    expect(review.changeSet.files.map(filePath)).toEqual(['a.txt', 'b.txt', 'c.txt']);
  });

  test('handles renames, deletions, binary files, and empty files', async () => {
    const repo = emptyRepo();
    const long = Array.from({ length: 20 }, (_, index) => `line ${index}`).join('\n') + '\n';
    write(repo, {
      'moved.txt': long,
      'edited.txt': long + 'x\n',
      'gone.txt': 'bye\n',
      'image.bin': Buffer.from([0, 1]),
    });
    commitAll(repo, 'Start');
    for (const name of ['moved.txt', 'edited.txt', 'gone.txt']) rmSync(join(repo, name));
    write(repo, {
      'new/moved.txt': long,
      'new/edited.txt': long + 'y\n',
      'image.bin': Buffer.from([0, 2]),
      'empty.txt': '',
    });
    git(repo, 'add', '--all');
    write(repo, { 'other.bin': Buffer.from([1, 0, 1]) });
    const review = await read(repo);

    expect(find(review, 'new/moved.txt')).toMatchObject({
      kind: 'renamed',
      oldPath: 'moved.txt',
      blocks: [],
    });
    expect(find(review, 'new/edited.txt').kind).toBe('renamed');
    expect(lines(find(review, 'new/edited.txt'))).toEqual(['-21 x', '+21 y']);
    expect(find(review, 'gone.txt')).toMatchObject({ kind: 'deleted', newPath: null });
    expect(find(review, 'empty.txt')).toMatchObject({ kind: 'added', oldPath: null, blocks: [] });
    for (const name of ['image.bin', 'other.bin']) {
      expect(find(review, name)).toMatchObject({
        kind: 'binary',
        status: { reason: 'binary' },
        blocks: [],
      });
    }
  });

  test('keeps unusual file names exact', async () => {
    const repo = emptyRepo();
    const names = ['with space.txt', 'größe 日本.txt', "it's [x] $(y).txt", 'b/a b/b.txt'];
    write(repo, Object.fromEntries(names.map((name) => [name, 'old\n'])));
    commitAll(repo, 'Start');
    write(repo, Object.fromEntries(names.map((name) => [name, 'new\n'])));
    const review = await read(repo);
    expect(review.changeSet.files.map(filePath).sort()).toEqual([...names].sort());
    for (const name of names) expect(lines(find(review, name))).toEqual(['-1 old', '+1 new']);
  });

  test('is not confused by content that looks like a diff', async () => {
    const repo = emptyRepo();
    write(repo, { 'a.txt': 'same\n-- old\n' });
    commitAll(repo, 'Start');
    write(repo, { 'a.txt': 'same\n++ new\ndiff --git a/x b/x\n@@ -1 +1 @@' });
    const review = await read(repo);
    expect(lines(find(review, 'a.txt'))).toEqual([
      '-2 -- old',
      '+2 ++ new',
      '+3 diff --git a/x b/x',
      '+4 @@ -1 +1 @@',
    ]);
  });

  test('does not count a missing final newline as a line', async () => {
    const repo = emptyRepo();
    write(repo, { 'a.txt': 'one\ntwo' });
    commitAll(repo, 'Start');
    write(repo, { 'a.txt': 'one\nthree', 'b.txt': 'one\ntwo' });
    const review = await read(repo);
    expect(lines(find(review, 'a.txt'))).toEqual(['-2 two', '+2 three']);
    expect(lines(find(review, 'b.txt'))).toEqual(['+1 one', '+2 two']);
  });

  test('ignores the Git settings of the developer', async () => {
    const repo = emptyRepo();
    write(repo, { 'a.txt': '1\n2\n3\n4\n5\n6\n' });
    commitAll(repo, 'Start');
    for (const [name, value] of [
      ['diff.noprefix', 'true'],
      ['diff.mnemonicPrefix', 'true'],
      ['diff.context', '0'],
      ['diff.external', 'does-not-exist'],
      ['color.ui', 'always'],
    ] as const) {
      git(repo, 'config', name, value);
    }
    write(repo, { 'a.txt': '1\n2\n3\nfour\n5\n6\n' });
    const review = await read(repo);
    expect(lines(find(review, 'a.txt'))).toEqual(['-4 4', '+4 four']);
    expect(review.hunks.get('a.txt')?.[0]?.rows).toHaveLength(7);
  });

  test('works before the first commit', async () => {
    const repo = emptyRepo();
    write(repo, { 'staged.txt': 'a\n' });
    git(repo, 'add', 'staged.txt');
    write(repo, { 'new.txt': 'b\n' });
    const review = await read(repo);
    expect(review.changeSet.files.map((file) => [filePath(file), file.kind])).toEqual([
      ['staged.txt', 'added'],
      ['new.txt', 'added'],
    ]);
  });

  test('lists submodules and nested repositories without opening them', async () => {
    const repo = emptyRepo();
    for (const name of ['library', 'nested']) {
      write(repo, { [`${name}/file.txt`]: 'secret\n' });
      git(join(repo, name), 'init', '--quiet');
      commitAll(join(repo, name), 'Inner');
    }
    // Adding a repository inside another one records it in the same way as a submodule.
    git(repo, 'add', 'library');
    git(repo, 'commit', '--quiet', '--message', 'Start');
    write(repo, { 'library/file.txt': 'secret 2\n' });
    commitAll(join(repo, 'library'), 'Inner change');

    const review = await read(repo);
    const submodule = { kind: 'submodule', status: { reason: 'submodule' }, blocks: [] };
    expect(find(review, 'library')).toMatchObject(submodule);
    expect(find(review, 'nested')).toMatchObject(submodule);
    expect(review.changeSet.files).toHaveLength(2);
    expect(review.contents.size).toBe(0);
  });

  test('never reads files behind a linked folder', async () => {
    const outside = emptyRepo();
    write(outside, { 'private/secret.txt': 'secret\n' });
    const repo = emptyRepo();
    write(repo, { '.gitignore': 'ignored/\n', 'ignored/secret.txt': 'secret\n', 'a.txt': 'a\n' });
    symlinkSync(join(outside, 'private'), join(repo, 'outside'), 'junction');
    symlinkSync(join(repo, 'ignored'), join(repo, 'inside'), 'junction');
    const review = await read(repo);
    const all = withExcludedFiles(review, new Set());
    expect(JSON.stringify([all.changeSet, [...all.hunks], [...all.contents]])).not.toContain(
      '"secret',
    );
    expect(find(all, 'a.txt').status).toEqual({ state: 'included' });
  });

  test('refuses unresolved conflicts and names the files', async () => {
    const repo = emptyRepo();
    write(repo, { 'a.txt': 'start\n' });
    commitAll(repo, 'Start');
    git(repo, 'switch', '--quiet', '--create', 'other');
    write(repo, { 'a.txt': 'theirs\n' });
    commitAll(repo, 'Theirs');
    git(repo, 'switch', '--quiet', 'main');
    write(repo, { 'a.txt': 'ours\n' });
    commitAll(repo, 'Ours');
    expect(() => git(repo, 'merge', 'other')).toThrow();
    await expect(read(repo)).rejects.toThrow(/unresolved merge conflicts: a\.txt/);
  });

  test('reads again when a file changes partway', async () => {
    const repo = emptyRepo();
    write(repo, { 'a.txt': 'old\n' });
    commitAll(repo, 'Start');
    write(repo, { 'a.txt': 'first\n' });
    const real = createGit(repo);
    let diffs = 0;
    const changing: RunGit = async (args, options) => {
      const output = await real(args, options);
      if (args[0] === 'diff' && ++diffs === 1) write(repo, { 'a.txt': 'second\n' });
      return output;
    };
    const review = await readUncommitted({ git: changing, repoRoot: repo });
    expect(lines(find(review, 'a.txt'))).toEqual(['-1 old', '+1 second']);
    expect(review.contents.get('a.txt')).toBe('second\n');
  });

  test('explains what to do outside a repository', async () => {
    const git = createGit(join(emptyRepo(), 'missing'));
    await expect(git(['status'])).rejects.toMatchObject({
      whatToDo: expect.stringContaining('Git') as string,
    });
  });
});

describe('excluded files', () => {
  test('excludes common generated files at any depth and lets the reviewer include them', async () => {
    const repo = emptyRepo();
    const generated = [
      'deno.lock',
      'nested/flake.lock',
      'mix.lock',
      'nested/pubspec.lock',
      'ios/Podfile.lock',
      'src/Model.g.cs',
      'src/Form.Designer.cs',
      'proto/message.pb.go',
      'python/message_pb2.py',
    ];
    const source = ['src/Model.cs', 'proto/message.go', 'python/message.py', 'deno.lock.example'];
    write(repo, Object.fromEntries([...generated, ...source].map((path) => [path, 'changed\n'])));
    const review = await read(repo);

    for (const path of generated) {
      expect(find(review, path).status).toEqual({ state: 'excluded', reason: 'generated' });
    }
    for (const path of source) {
      expect(find(review, path).status).toEqual({ state: 'included' });
    }
    const chosen = withExcludedFiles(review, new Set(generated.slice(1)));
    expect(find(chosen, generated[0]!).status).toEqual({ state: 'included' });
    expect(countIncludedLines(chosen.changeSet)).toBe(countIncludedLines(review.changeSet) + 1);
    const configured = await readUncommitted({
      git: createGit(repo),
      repoRoot: repo,
      generatedFiles: [],
    });
    expect(configured.changeSet.files.every((file) => file.status.state === 'included')).toBe(true);
  });

  test('follow the choice of the developer, and do not count toward the size', async () => {
    const review = await read(sampleRepo());
    const all = countIncludedLines(review.changeSet);
    const chosen = withExcludedFiles(review, new Set(['src/retry.ts']));
    expect(find(chosen, 'src/retry.ts').status).toEqual({
      state: 'excluded',
      reason: 'by developer',
    });
    expect(find(chosen, 'package-lock.json').status).toEqual({ state: 'included' });
    expect(all).toBeGreaterThan(0);
    expect(countIncludedLines(chosen.changeSet)).toBe(all - 10 + 3);
  });
});
