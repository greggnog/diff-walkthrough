import { readFileSync } from 'node:fs';
import { describe, expect, test, vi } from 'vitest';
import { explain, outline, setUp, type Script } from './review-setup.ts';
import { readBranch, type Review } from '../../src/core/git/change-set.ts';
import { DEFAULT_GENERATED_FILES } from '../../src/core/git/generated-files.ts';
import { describeSource } from '../../src/extension/describe-source.ts';
import { colorLines } from '../../src/extension/highlight.ts';
import { panelMessageSchema } from '../../src/extension/messages.ts';
import { commitAll, git, write } from '../fixtures/sample-repo.ts';

describe('code', () => {
  test('shows more lines on request, only for files in the step', async () => {
    const { controller, start, reload } = await setUp();
    await start();
    const rows = async () =>
      (await reload()).steps[1]?.files?.find(({ path }) => path === 'src/upload.ts')?.rows;
    await vi.waitFor(async () => expect(await rows()).toBeDefined());
    expect((await rows())!.some((row) => row.type === 'gap')).toBe(false);
    const count = (await rows())!.length;
    const more = { type: 'showMoreLines', stepId: 's2', from: 0, to: 99 } as const;
    await controller.handle({ ...more, path: 'src/retry.ts' });
    await controller.handle({ ...more, path: '../secret' });
    expect(await rows()).toHaveLength(count);
  });

  test('opens both versions, only for files in the step', async () => {
    const { repoRoot, controller, start, open } = await setUp();
    await start();
    const request = { type: 'openInEditor', stepId: 's2', target: 'comparison' } as const;
    await controller.handle({ ...request, path: 'src/upload.ts' });
    const opened = open.mock.calls[0]![0];
    expect(opened.before).toBe(git(repoRoot, 'show', 'HEAD:src/upload.ts').trimEnd());
    expect(opened.after).toContain('withRetry');
    for (const path of ['src/retry.ts', '.env', '../outside']) {
      await controller.handle({ ...request, path });
    }
    expect(open).toHaveBeenCalledOnce();
  });
});

describe('a branch that is not checked out', () => {
  const reason = 'The server rejects larger batches.';
  // In the feature branch: C1 is in README.md, and C2 is limit.ts.
  const script: Script = async (call) => {
    const steps = [{ id: 's1', title: 'Limit', refs: [{ blockId: 'C1' }, { blockId: 'C2' }] }];
    await call('submit_outline', { ...outline, steps });
    const { commits } = (await branchReview!).changeSet;
    const source = { kind: 'commit', location: commits[0]!.sha.slice(0, 8), quote: reason };
    await call('submit_step', { ...explain('s1'), why: { text: 'Large batches fail.', source } });
  };
  let branchReview: Promise<Review> | undefined;
  const setUpBranch = () =>
    setUp(script, 1000, (options) => {
      const refs = { base: 'refs/heads/main', head: 'refs/heads/feature' };
      return (branchReview = readBranch(options, refs));
    });

  test('names the commit that a reason comes from', async () => {
    const { controller, start, last, reload } = await setUpBranch();
    await controller.handle({ type: 'ready' });
    expect(last('showStart')?.start.title).toBe('feature');
    expect(last('showStart')?.start.baseTokens).toBeGreaterThan(0);
    await start([]);
    const view = await reload();
    expect(view.state).toBe('complete');
    expect(view.details).toBe('What feature changed since it split from main, in 1 commit.');
    const { sha } = (await branchReview!).changeSet.commits[0]!;
    expect(view.steps[0]?.step).toMatchObject({
      why: { source: { kind: 'commit', location: sha, quote: reason } },
    });
  });

  test('opens only the comparison, with the reviewed code', async () => {
    const { controller, start, open, reload } = await setUpBranch();
    await start([]);
    await vi.waitFor(async () => expect((await reload()).steps[0]?.files).toBeDefined());
    expect((await reload()).steps[0]?.files?.some((file) => file.canOpenFile)).toBe(false);
    const request = { type: 'openInEditor', stepId: 's1', path: 'src/limit.ts' } as const;
    await controller.handle({ ...request, target: 'file' });
    expect(open).not.toHaveBeenCalled();
    await controller.handle({ ...request, target: 'comparison' });
    expect(open.mock.calls[0]![0]).toMatchObject({
      before: null,
      after: 'export const MAX_FILES = 100;',
    });
  });

  test('is out of date only when the branch itself changes', async () => {
    const { repoRoot, controller, start, last } = await setUpBranch();
    await start([]);
    write(repoRoot, { 'README.md': 'Edited in the working folder\n' });
    await controller.checkOutdated();
    expect(last('outdated')).toBeUndefined();
    git(repoRoot, 'stash', '--quiet', '--include-untracked');
    git(repoRoot, 'switch', '--quiet', 'feature');
    write(repoRoot, { 'src/limit.ts': 'export const MAX_FILES = 50;\n' });
    commitAll(repoRoot, 'Lower the limit');
    await controller.checkOutdated();
    expect(last('outdated')?.outdated).toEqual({ walkthrough: true, steps: ['s1'] });
  });
});

describe('the description of a commit', () => {
  const describeCommit = (parent: string | null, isMerge: boolean) =>
    describeSource({
      source: { kind: 'commit', sha: 'abcdef123456', parent, isMerge },
      commits: [{ sha: 'abcdef123456', message: 'Fix login\n\nMore text' }],
    });

  test('says what it is compared with', () => {
    expect(describeCommit('1', false)).toEqual({
      title: 'Commit abcdef1',
      details: 'Fix login (abcdef1). Compared with the commit before it.',
    });
    expect(describeCommit('1', true).details).toContain('merge commit');
    expect(describeCommit(null, false).details).toContain('first commit');
  });
});

describe('messages from the panel', () => {
  test.each([
    [{ type: 'unknown' }],
    [{ type: 'start', agentId: 'a' }],
    [{ type: 'openInEditor', stepId: 's1', path: 'a', target: 'terminal' }],
    [{ type: 'showMoreLines', stepId: 's1', path: 'a', from: -1, to: 2 }],
    ['ready'],
  ])('%j is refused', (message) => {
    expect(panelMessageSchema.safeParse(message).success).toBe(false);
  });
});

describe('syntax colors', () => {
  test('keep the text of every line exactly', async () => {
    const lines = ["const a = '<b>';", '', '  // done'];
    const colored = await colorLines('src/a.ts', lines);
    expect(colored?.map((line) => line.map(({ text }) => text).join(''))).toEqual(lines);
    expect(colored?.[0]?.some(({ light, dark }) => light !== dark)).toBe(true);
  });

  test.each([
    ['src/App.xaml', '<Window Title="Main" />'],
    ['Views/Index.cshtml', '<h1>@Model.Title</h1>'],
    ['tools/Build.psm1', "function Get-Item { 'x' }"],
    ['src/Types.fsi', 'val add : int -> int'],
    ['build.gradle', "apply plugin: 'java'"],
    ['ci/Jenkinsfile', "node { echo 'x' }"],
    ['Gemfile', "gem 'rails'"],
    ['lib/app.ex', 'def add(a, b), do: a + b'],
  ])('know %s', async (path, line) => {
    const colored = await colorLines(path, [line]);
    expect(colored?.[0]?.map(({ text }) => text).join('')).toBe(line);
    expect(new Set(colored?.[0]?.map(({ light }) => light)).size).toBeGreaterThan(1);
  });

  test('do not take long for very long lines', async () => {
    const long = 'f({ b: 1, c: "x" });'.repeat(250);
    const started = performance.now();
    const colored = await colorLines('a.ts', ['const a = 1;', ...new Array<string>(50).fill(long)]);
    expect(colored?.[0]?.length).toBeGreaterThan(1);
    expect(colored?.[1]?.map(({ text }) => text).join('')).toBe(long);
    expect(await colorLines('a.ts', new Array<string>(200).fill(long))).toBeUndefined();
    expect(performance.now() - started).toBeLessThan(2000);
  });

  test('are left out for unknown languages and very long files', async () => {
    expect(await colorLines('a.unknown', ['x'])).toBeUndefined();
    expect(await colorLines('constructor', ['x'])).toBeUndefined();
    expect(await colorLines('a.ts', new Array<string>(5001).fill('x'))).toBeUndefined();
  });
});

test('the default setting lists the same generated files as the code', () => {
  const manifest = JSON.parse(readFileSync('package.json', 'utf8')) as {
    contributes: {
      configuration: { properties: Record<string, { default: unknown; scope?: string }> };
    };
  };
  const { properties } = manifest.contributes.configuration;
  expect(properties['diffWalkthrough.generatedFiles']?.default).toEqual(DEFAULT_GENERATED_FILES);
  expect(properties['diffWalkthrough.claudePath']?.scope).toBe('machine');
});
