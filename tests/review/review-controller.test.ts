import { describe, expect, test, vi } from 'vitest';
import { complete, explain, outline, setUp } from './review-setup.ts';
import { AgentError } from '../../src/core/agent/connector.ts';
import { write } from '../fixtures/sample-repo.ts';

describe('the walkthrough', () => {
  test('arrives step by step, with its code, and starts only once', async () => {
    const { start, posted, reload, run } = await setUp();
    await Promise.all([start(), start()]);
    expect(run).toHaveBeenCalledOnce();
    await vi.waitFor(async () => {
      expect((await reload()).steps.every((step) => step.files)).toBe(true);
    });
    const first = posted.filter((message) => message.type === 'showWalkthrough');
    expect(first[0]?.walkthrough).toMatchObject({ state: 'outlining', steps: [] });
    expect(first[1]?.walkthrough.steps.map(({ step }) => step.status)).toEqual([
      'pending',
      'pending',
    ]);

    const view = await reload();
    expect(view.state).toBe('complete');
    expect(view.uncovered).toEqual([
      { path: 'package-lock.json', reason: 'generated', changedLines: 3, canShow: false },
    ]);
    expect(view.steps[1]?.files?.map((file) => file.path)).toEqual([
      'src/send.ts',
      'src/upload.ts',
    ]);
    expect(view.steps[0]?.files?.[0]).toMatchObject({ kind: 'added', adds: true, removes: false });
  });

  test('keeps finished steps when stopped, and says that it is incomplete', async () => {
    const { controller, start, reload, last } = await setUp(async (call, signal) => {
      await call('submit_outline', outline);
      await call('submit_step', explain('s1'));
      await new Promise((resolve) => signal.addEventListener('abort', resolve));
      throw new AgentError('cancelled', 'Cancelled', 'Start again');
    });
    const running = start();
    await vi.waitFor(() => expect(last('stateChanged')?.state).toBe('explaining'));
    await controller.handle({ type: 'cancel' });
    await running;
    const view = await reload();
    expect(view.state).toBe('incomplete');
    expect(view.steps.map(({ step }) => step.status)).toEqual(['ready', 'pending']);
    expect(last('showError')).toBeUndefined();
  });

  test('says what the agent looked up, also after the panel was hidden', async () => {
    let finish!: () => void;
    const { start, posted, reload, last } = await setUp(async (call) => {
      await call('read_file', { path: '.env', version: 'after' });
      expect(last('lookedUp')).toBeUndefined();
      await call('read_file', { path: 'src/upload.ts', version: 'after' });
      await new Promise<void>((resolve) => (finish = resolve));
      await call('search_code', { text: 'retry' });
      await complete(call, new AbortController().signal);
    });
    const running = start();
    const lookup = { kind: 'file', path: 'src/upload.ts' };
    await vi.waitFor(() => expect(last('lookedUp')?.lookup).toEqual(lookup));
    const view = await reload();
    expect(view.lastLookup).toEqual(lookup);
    expect(view.elapsedMs).toBeGreaterThanOrEqual(0);
    finish();
    await running;
    expect(posted.filter((message) => message.type === 'lookedUp')).toHaveLength(2);
    expect(last('lookedUp')?.lookup).toEqual({ kind: 'search' });
    const finished = await reload();
    expect(finished.lastLookup).toBeUndefined();
    expect(finished.elapsedMs).toBeUndefined();
  });

  test('still shows what went wrong after the panel was hidden', async () => {
    const { start, reload } = await setUp(() =>
      Promise.reject(new AgentError('usage-limit', 'Limit reached', 'Wait')),
    );
    await start();
    expect((await reload()).problem).toEqual({ message: 'Limit reached', whatToDo: 'Wait' });
  });

  test('reports how a run went, without details that could contain code', async () => {
    const cause = Object.assign(new Error('sk-secret'), { code: 'Unknown' });
    const { start, onFinished } = await setUp(async (call) => {
      await call('submit_outline', outline);
      await call('submit_step', explain('s1'));
      throw new AgentError('failed', 'It stopped', 'Try again', { cause });
    });
    await start();
    const summary = onFinished.mock.calls[0]![0];
    expect(summary).toMatchObject({
      agent: 'Scripted',
      state: 'incomplete',
      steps: { ready: 1, failed: 0, pending: 1 },
      changedLines: 17,
      reasonSources: { found: 0, none: 1, unknownLocation: 0, quoteNotFound: 0 },
      problem: { code: 'failed', message: 'It stopped', cause: 'Error Unknown' },
    });
    expect(summary.outlineSeconds).toBeLessThanOrEqual(summary.seconds);
    expect(JSON.stringify(summary)).not.toContain('sk-secret');
  });

  test('remembers visited steps', async () => {
    const { controller, start, reload } = await setUp();
    await start();
    for (const stepId of ['s2', 's2', 'unknown'])
      await controller.handle({ type: 'visitStep', stepId });
    expect((await reload()).visited).toEqual(['s2']);
  });

  test('marks steps as out of date when their lines change', async () => {
    const { repoRoot, controller, start, last, reload } = await setUp();
    await start();
    await controller.checkOutdated();
    expect(last('outdated')).toBeUndefined();
    write(repoRoot, { 'src/upload.ts': 'export {};\n' });
    await controller.checkOutdated();
    expect(last('outdated')?.outdated).toEqual({ walkthrough: true, steps: ['s2'] });
    expect((await reload()).outdated.steps).toEqual(['s2']);
  });

  test('notices edits made while it was being created', async () => {
    let repo = '';
    const { repoRoot, start, last } = await setUp(async (call) => {
      write(repo, { 'src/retry.ts': 'export {};\n' });
      await complete(call, new AbortController().signal);
    });
    repo = repoRoot;
    await start();
    expect(last('outdated')?.outdated.steps).toEqual(['s1']);
  });
});
