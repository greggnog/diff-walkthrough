import { describe, expect, test, vi } from 'vitest';
import { complete, setUp } from './review-setup.ts';
import { type AgentConnector } from '../../src/core/agent/connector.ts';
import { readBranch, type ReviewOptions } from '../../src/core/git/change-set.ts';
import { git } from '../fixtures/sample-repo.ts';

describe('the start screen', () => {
  test('shows the agent, files, and limits without sending anything', async () => {
    const { controller, run, last } = await setUp();
    await controller.handle({ type: 'ready' });
    const { start } = last('showStart')!;
    expect(start.agents).toEqual([{ id: 'a', label: 'Scripted', tokenLimit: 150_000 }]);
    expect(
      start.files.map(({ path, changedLines, included, reason }) => [
        path,
        changedLines,
        included,
        reason,
      ]),
    ).toEqual([
      ['package-lock.json', 3, false, 'generated'],
      ['src/send.ts', 4, true, undefined],
      ['src/upload.ts', 3, true, undefined],
      ['src/retry.ts', 10, true, undefined],
    ]);
    expect(run).not.toHaveBeenCalled();
  });

  test('sends only what was chosen, with the note', async () => {
    const { start, run } = await setUp();
    await start(['package-lock.json', 'src/send.ts'], '  Uploads kept failing ');
    const { material } = run.mock.calls[0]![0];
    expect(material).toContain('Uploads kept failing');
    expect(material).toContain('src/upload.ts');
    expect(material).not.toContain('src/send.ts (');
  });

  test('can be corrected after a problem', async () => {
    const { start, run, last } = await setUp(complete, 12);
    await start();
    expect(last('showError')?.problem.message).toContain('too large');
    expect(run).not.toHaveBeenCalled();
    await start(['package-lock.json', 'src/retry.ts']);
    expect(run).toHaveBeenCalledOnce();
  });

  test('remembers the agent, and offers the one from last time', async () => {
    const { controller, start, last, onAgentChosen } = await setUp();
    await controller.handle({ type: 'ready' });
    expect(last('showStart')?.start.lastAgentId).toBe('b');
    expect(onAgentChosen).not.toHaveBeenCalled();
    await start();
    expect(onAgentChosen).toHaveBeenCalledExactlyOnceWith('a');
  });

  test('looks for models again when they change, but not once it has started', async () => {
    const { controller, start, posted, discover } = await setUp();
    await controller.refreshModels();
    expect(discover).not.toHaveBeenCalled();
    await controller.handle({ type: 'ready' });
    discover.mockResolvedValue([]);
    await controller.refreshModels();
    expect(posted.every((message) => message.type === 'showStart')).toBe(true);
    expect(posted.at(-1)).toMatchObject({ start: { agents: [] } });
    discover.mockResolvedValue([{ id: 'a', label: 'Scripted', inputTokenLimit: 200_000 }]);
    await controller.refreshModels();
    await start();
    discover.mockClear();
    await controller.refreshModels();
    expect(discover).not.toHaveBeenCalled();
  });

  test('closes when cancelled', async () => {
    const { controller, close, run } = await setUp();
    await controller.handle({ type: 'cancel' });
    expect(close).toHaveBeenCalledOnce();
    expect(run).not.toHaveBeenCalled();
  });
});

describe('prompts', () => {
  const prompt = (id: string, text: string) => ({
    id,
    conversationId: 'c1',
    conversationTitle: 'Uploads',
    time: new Date('2026-01-01T10:00:00Z'),
    text,
    ledToEdit: true,
  });
  const found = [prompt('p1', 'Add retries'), prompt('p2', 'Something private')];

  test('are looked for after the start screen is shown, with the changed lines', async () => {
    const find = vi.fn<NonNullable<AgentConnector['findPrompts']>>(() => Promise.resolve(found));
    const { controller, posted, repoRoot } = await setUp(complete, 1000, undefined, find);
    await controller.handle({ type: 'ready' });
    await controller.handle({ type: 'ready' });
    expect(posted[0]).not.toHaveProperty('start.prompts');
    expect(posted.at(-1)).toMatchObject({
      start: { prompts: [{ id: 'p1', time: '2026-01-01T10:00:00.000Z' }, { id: 'p2' }] },
    });
    expect(find).toHaveBeenCalledOnce();
    const query = find.mock.calls[0]![0];
    expect(query.changes.map(({ path }) => path)).toEqual([
      'src/send.ts',
      'src/upload.ts',
      'src/retry.ts',
    ]);
    expect(query.changes[1]!.addedLines).toContain('    await withRetry(() => send(file), 3);');
    const lastCommit = Number(git(repoRoot, 'log', '-1', '--format=%ct').trim());
    expect(query.since).toEqual(new Date(lastCommit * 1000));
  });

  test('are sent only if they were shown and kept, as edited', async () => {
    const find = () => Promise.resolve(found);
    const { controller, run } = await setUp(complete, 1000, undefined, find);
    await controller.handle({ type: 'ready' });
    const prompts = [
      { id: 'p1', text: ' Add retries, the server is flaky ' },
      { id: 'unknown', text: 'Never shown' },
    ];
    await controller.handle({ type: 'start', agentId: 'a', excludedPaths: [], note: '', prompts });
    const { material } = run.mock.calls[0]![0];
    expect(material).toContain(
      'Conversation c1, 2026-01-01T10:00:00.000Z\nAdd retries, the server',
    );
    expect(material).not.toContain('Something private');
    expect(material).not.toContain('Never shown');
  });

  test('are not looked for when reviewing a branch', async () => {
    const find = vi.fn(() => Promise.resolve(found));
    const refs = { base: 'refs/heads/main', head: 'refs/heads/feature' };
    const read = (options: ReviewOptions) => readBranch(options, refs);
    const { controller, last } = await setUp(complete, 1000, read, find);
    await controller.handle({ type: 'ready' });
    expect(find).not.toHaveBeenCalled();
    expect(last('showStart')?.start.prompts).toEqual([]);
  });

  test('do not stop the review when the search fails', async () => {
    const find = () => Promise.reject(new Error('Unreadable'));
    const setup = await setUp(complete, 1000, undefined, find);
    await setup.controller.handle({ type: 'ready' });
    expect(setup.onPromptSearchFailed).toHaveBeenCalledOnce();
    expect(setup.last('showStart')?.start.prompts).toEqual([]);
    await setup.start();
    expect(setup.run).toHaveBeenCalledOnce();
  });
});
