import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test, vi } from 'vitest';
import { AgentError } from '../../src/core/agent/connector.ts';
import { WalkthroughError } from '../../src/core/errors.ts';
import { readUncommitted } from '../../src/core/git/change-set.ts';
import { createGit } from '../../src/core/git/run-git.ts';
import { WalkthroughStore } from '../../src/core/store/walkthrough-store.ts';
import type { ExtensionMessage } from '../../src/extension/messages.ts';
import { ReviewController, type OpenRequest } from '../../src/extension/review-controller.ts';
import { commitAll, write } from '../fixtures/sample-repo.ts';
import { complete, explain, outline, setUp } from './review-setup.ts';

function newStore(): WalkthroughStore {
  const folder = mkdtempSync(join(tmpdir(), 'diff-walkthrough-store-'));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  return new WalkthroughStore(join(folder, 'saved'));
}

/** Creates a walkthrough, visits a step, and opens it again as after a restart. */
async function setUpSaved() {
  const store = newStore();
  const first = await setUp(complete, 1000, undefined, undefined, (saved, isUpdate) =>
    isUpdate ? store.update(saved) : store.save(saved),
  );
  await first.start();
  await first.controller.handle({ type: 'visitStep', stepId: 's2' });
  const { walkthroughs } = await store.list();
  const { walkthrough, review } = await store.load(walkthroughs[0]!.id);
  const { repoRoot } = first;
  const git = createGit(repoRoot);
  const posted: ExtensionMessage[] = [];
  const open = vi.fn<(request: OpenRequest) => Promise<void>>(() => Promise.resolve());
  const controller = new ReviewController({
    git,
    review,
    connectors: [],
    maxChangedLines: 1000,
    readCurrent: async () => (await readUncommitted({ git, repoRoot })).changeSet,
    colorLines: () => Promise.resolve(undefined),
    open,
    post: (message) => posted.push(message),
    saved: walkthrough,
    save: (saved) => store.update(saved),
    deleteSaved: (id) => store.delete(id),
    createNew: () => Promise.resolve(),
    close: () => undefined,
  });
  const reopen = async () => {
    await controller.handle({ type: 'ready' });
    await controller.handle({ type: 'ready' });
    return posted.findLast((message) => message.type === 'showWalkthrough')!.walkthrough;
  };
  return { first, store, controller, reopen, repoRoot, open, posted };
}

test('saves a complete walkthrough, and then its progress', async () => {
  const { controller, start, save, last, reload } = await setUp();
  await start();
  expect(save).toHaveBeenCalledOnce();
  expect(save.mock.calls[0]).toMatchObject([{ walkthrough: { state: 'complete' } }, false]);
  expect(last('stateChanged')?.isSaved).toBe(true);
  for (const stepId of ['s2', 's2']) await controller.handle({ type: 'visitStep', stepId });
  expect(save).toHaveBeenCalledTimes(2);
  expect(save.mock.calls[1]).toMatchObject([
    { walkthrough: { progress: { visited: ['s2'], current: 's2' } } },
    true,
  ]);
  expect((await reload()).current).toBe('s2');
});

test('does not save an incomplete walkthrough', async () => {
  const { start, save, reload, controller, deleteSaved } = await setUp(async (call) => {
    await call('submit_outline', outline);
    await call('submit_step', explain('s1'));
    throw new AgentError('failed', 'It stopped', 'Try again');
  });
  await start();
  await controller.handle({ type: 'visitStep', stepId: 's1' });
  expect(save).not.toHaveBeenCalled();
  expect((await reload()).isSaved).toBe(false);
  await controller.handle({ type: 'deleteWalkthrough' });
  expect(deleteSaved).not.toHaveBeenCalled();
});

test('stays readable when it cannot be saved, and says so', async () => {
  const save = () => Promise.reject(new WalkthroughError('Not saved', 'Free up space'));
  const { start, reload } = await setUp(complete, 1000, undefined, undefined, save);
  await start();
  const view = await reload();
  expect(view).toMatchObject({ state: 'complete', isSaved: false });
  expect(view.problem).toEqual({ message: 'Not saved', whatToDo: 'Free up space' });
});

test('reopens with its progress and code, without an agent', async () => {
  const { first, reopen, posted } = await setUpSaved();
  const view = await reopen();
  expect(view).toMatchObject({ state: 'complete', isSaved: true, visited: ['s2'], current: 's2' });
  expect(view.outdated).toEqual({ walkthrough: false, steps: [] });
  const original = await first.reload();
  await vi.waitFor(async () => {
    expect((await first.reload()).steps.every((step) => step.files)).toBe(true);
  });
  expect(view.steps).toEqual((await first.reload()).steps);
  expect(view.uncovered).toEqual(original.uncovered);
  expect(first.run).toHaveBeenCalledOnce();
  expect(posted.some((message) => message.type === 'showStart')).toBe(false);
});

test('still shows the reviewed code after it was changed, and says that it is out of date', async () => {
  const { reopen, repoRoot, controller, open } = await setUpSaved();
  write(repoRoot, { 'src/upload.ts': 'export {};\n' });
  rmSync(join(repoRoot, 'src/retry.ts'));
  const view = await reopen();
  expect(view.outdated).toEqual({ walkthrough: true, steps: ['s1', 's2'] });
  const file = view.steps[1]?.files?.find(({ path }) => path === 'src/upload.ts');
  expect(JSON.stringify(file?.rows)).toContain('withRetry(() => send(file), 3)');
  const request = { type: 'openInEditor', target: 'comparison' } as const;
  await controller.handle({ ...request, stepId: 's1', path: 'src/retry.ts' });
  expect(open.mock.calls[0]![0].after).toContain('often drops connections');
});

test('is out of date after its changes are committed', async () => {
  const { reopen, repoRoot } = await setUpSaved();
  commitAll(repoRoot, 'Retry uploads');
  expect((await reopen()).outdated.walkthrough).toBe(true);
});

test('is not saved again by progress after it was deleted', async () => {
  const { reopen, controller, store } = await setUpSaved();
  await reopen();
  await controller.handle({ type: 'deleteWalkthrough' });
  await controller.handle({ type: 'visitStep', stepId: 's1' });
  expect(await store.list()).toEqual({ walkthroughs: [], unreadable: 0 });
});
