import { describe, expect, test, vi } from 'vitest';
import { setUp } from './pull-request-setup.ts';

describe('drafts', () => {
  const EDITOR = '00000000-0000-4000-8000-000000000001';
  const location = { path: 'src/limit.ts', side: 'after' as const, startLine: 1, line: 1 };
  const save = (body: string, more = {}) => ({
    ...{ type: 'saveDraft' as const, editorId: EDITOR, location, body },
    ...more,
  });

  test('are saved on this computer only, and are there after reopening', async () => {
    const { controller, start, reopen, last, requests, run, drafts } = await setUp();
    await controller.handle({ type: 'ready' });
    await start();
    const sentBefore = requests.length;
    await controller.handle(save('Why 100?'));
    expect(last('draftSaved')).toEqual({ type: 'draftSaved', editorId: EDITOR });
    const [draft] = last('drafts')!.drafts;
    expect(draft).toMatchObject({ location, original: location, body: 'Why 100?' });
    expect(draft!.lineText).toContain('export');

    // As when the panel was hidden before the result arrived.
    await controller.handle(save('Why 100?'));
    expect(last('drafts')!.drafts).toHaveLength(1);
    await controller.handle(save('Why not 50?', { draftId: draft!.id }));
    expect(requests).toHaveLength(sentBefore);
    expect(run).toHaveBeenCalledOnce();
    await reopen();
    await vi.waitFor(() => expect(last('drafts')?.drafts).toHaveLength(1));
    expect(last('drafts')!.drafts[0]!.body).toBe('Why not 50?');

    await controller.handle({ type: 'deleteDraft', draftId: draft!.id });
    expect((await drafts.list()).drafts).toEqual([]);
    expect(last('drafts')!.drafts).toEqual([]);
  });

  test('are never sent to the agent', async () => {
    const { controller, start, run } = await setUp();
    await controller.handle(save('A private thought'));
    await start();
    const { instructions, material } = run.mock.calls[0]![0];
    expect(`${instructions}${material}`).not.toContain('A private thought');
  });

  test('are refused where GitHub accepts no comment, or without text', async () => {
    const { controller, start, last, drafts } = await setUp();
    await start();
    for (const [message, problem] of [
      [save('Text', { location: { ...location, line: 900 } }), 'does not accept'],
      [save('Text', { location: { ...location, path: '../secret' } }), 'does not accept'],
      [save(' \n '), 'empty'],
      [save('x'.repeat(65_537)), 'too long'],
      [save('Text', { draftId: '00000000-0000-4000-8000-000000000009' }), 'another window'],
    ] as const) {
      await controller.handle(message);
      expect(last('draftSaved')?.problem?.message).toContain(problem);
    }
    expect((await drafts.list()).drafts).toEqual([]);
  });

  test('keep their text when their lines are not in this version', async () => {
    const { controller, start, last, drafts } = await setUp();
    await start();
    await controller.handle(save('About an old line'));
    const [draft] = (await drafts.list()).drafts;
    await drafts.update({ ...draft!, head: 'e'.repeat(40), lineText: 'no longer there' });
    await controller.refreshDrafts();
    expect(last('drafts')!.drafts[0]!.location).toBeUndefined();

    const { type, editorId, body } = save('Still true');
    await controller.handle({ type, editorId, body, draftId: draft!.id });
    expect((await drafts.list()).drafts[0]).toMatchObject({
      body: 'Still true',
      head: 'e'.repeat(40),
    });
    await controller.handle(save('Moved', { draftId: draft!.id }));
    expect(last('drafts')!.drafts).toMatchObject([{ body: 'Moved', location }]);
  });

  test('can be written on changes that no step covers', async () => {
    const { controller, start, last } = await setUp();
    await start({}, ['README.md']);
    const { uncovered } = last('stateChanged')!;
    expect(uncovered).toMatchObject([{ path: 'README.md', canShow: true }]);
    await controller.handle({ type: 'showUncovered', path: 'README.md' });
    const { file } = last('uncoveredFile')!;
    const row = file.rows.find(({ type }) => type === 'added');
    if (row?.type !== 'added') throw new Error('No added line');
    const line = row.newLine!;
    expect(file.commentable!.after.some(([from, to]) => from <= line && line <= to)).toBe(true);
    const readme = { path: 'README.md', side: 'after' as const, startLine: line, line };
    await controller.handle(save('Is this right?', { location: readme }));
    expect(last('drafts')!.drafts).toMatchObject([{ location: readme }]);
    // A step covers this file, so it is not opened from here.
    await controller.handle({ type: 'showUncovered', path: 'src/limit.ts' });
    expect(last('uncoveredFile')!.file.path).toBe('README.md');
  });
});
