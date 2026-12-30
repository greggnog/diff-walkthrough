import { describe, expect, test, vi } from 'vitest';
import type { PanelMessage } from '../../src/extension/messages.ts';
import type { PullRequestAccess } from '../../src/extension/review-controller.ts';
import type { SubmitResult } from '../../src/github/submit-review.ts';
import { ATTACK, setUp } from './pull-request-setup.ts';

const REVIEW_URL = 'https://github.com/octo/uploads/pull/7#pullrequestreview-1';

describe('submitting', () => {
  const EDITOR = '00000000-0000-4000-8000-000000000001';
  const saveDraft = {
    type: 'saveDraft' as const,
    editorId: EDITOR,
    location: { path: 'src/limit.ts', side: 'after' as const, startLine: 1, line: 1 },
    body: 'Why 100?',
  };

  async function setUpSubmit(answer?: Record<string, unknown>, agentText?: string) {
    const own = {
      account: 'octocat',
      newestHead: '',
      state: 'open' as 'open' | 'merged',
      isOwn: false,
      reviews: [] as { state: string }[],
      time: new Date('2026-01-03T10:00:00Z'),
    };
    const submitter = {
      isUnclear: vi.fn(() => Promise.resolve(false)),
      getOwnReviews: vi.fn(() => Promise.resolve({ ...own, reviews: own.reviews as never[] })),
      submit: vi.fn((): Promise<SubmitResult> =>
        Promise.resolve({ state: 'posted', url: REVIEW_URL }),
      ),
      check: vi.fn<PullRequestAccess['submitter']['check']>(),
    };
    const openOnGitHub = vi.fn(() => Promise.resolve());
    const loadThreads = vi.fn(() => Promise.resolve({ threads: [], isComplete: true }));
    const all = await setUp({
      access: { submitter, openOnGitHub, loadThreads },
      ...(answer && { answer }),
      ...(agentText !== undefined && { agentText }),
    });
    await all.start();
    await all.controller.handle(saveDraft);
    const [draft] = (await all.drafts.list()).drafts;
    own.newestHead = draft!.head;
    const { controller, last } = all;
    const view = () => last('showSubmit')!.submit;
    const open = async (isNew = false) => {
      await controller.handle({ type: 'openSubmit', isNew });
      return view();
    };
    type Message = Extract<PanelMessage, { type: 'submitReview' }>;
    const submit = (more: Partial<Omit<Message, 'type'>> = {}) => {
      const shown = view();
      const viewId = shown.state === 'ready' ? shown.id : EDITOR;
      return controller.handle({
        ...{ type: 'submitReview', viewId, decision: 'comment', body: '', useOlderVersion: false },
        ...more,
      });
    };
    return { ...all, own, submitter, openOnGitHub, loadThreads, draft: draft!, view, open, submit };
  }

  test('shows what will be posted, then posts exactly that', async () => {
    const { open, submit, submitter, view, draft, controller, openOnGitHub, loadThreads } =
      await setUpSubmit();
    expect(await open()).toMatchObject({
      state: 'ready',
      pullRequest: 'octo/uploads#7',
      title: 'Limit uploads',
      account: 'octocat',
      version: draft.head.slice(0, 7),
      drafts: [{ body: 'Why 100?', location: saveDraft.location }],
      leftOut: 0,
      hasNewerVersion: false,
      hasPendingReview: false,
    });
    expect(submitter.submit).not.toHaveBeenCalled();
    await submit({ body: 'Overall' });
    expect(submitter.submit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        ...{ pullRequestId: 'PR_1', head: draft.head, decision: 'comment', body: 'Overall' },
        drafts: [{ draft, location: saveDraft.location }],
      }),
      expect.objectContaining({ account: 'octocat' }),
    );
    expect(view()).toEqual({ state: 'posted' });
    // The posted comments are among the existing ones now.
    expect(loadThreads).toHaveBeenCalled();
    await controller.handle({ type: 'openOnGitHub', isReview: true });
    expect(openOnGitHub).toHaveBeenLastCalledWith(REVIEW_URL);

    // The result stays until the reviewer wants to write another review.
    expect(await open()).toEqual({ state: 'posted' });
    expect(await open(true)).toMatchObject({ state: 'ready' });
  });

  test('posts nothing if something changed since it was shown', async () => {
    const { open, submit, submitter, view, own, drafts, draft } = await setUpSubmit();
    await open();
    await drafts.update({ ...draft, body: 'Edited in another window' });
    await submit();
    expect(view()).toMatchObject({
      state: 'ready',
      drafts: [{ body: 'Edited in another window' }],
      problem: { message: expect.stringContaining('changed') as string },
    });
    own.account = 'someone-else';
    await submit();
    expect(view()).toMatchObject({ state: 'ready', account: 'someone-else' });
    await submit({ viewId: EDITOR });
    expect(submitter.submit).not.toHaveBeenCalled();
  });

  test('asks again when there are newer commits, even if they arrive at the last moment', async () => {
    const { open, submit, submitter, view, own, draft } = await setUpSubmit();
    await open();
    own.newestHead = 'd'.repeat(40);
    // The reviewer cannot have confirmed what they were not shown.
    await submit({ useOlderVersion: true });
    expect(view()).toMatchObject({ state: 'ready', hasNewerVersion: true });
    await submit();
    expect(submitter.submit).not.toHaveBeenCalled();
    await submit({ useOlderVersion: true });
    expect(submitter.submit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ head: draft.head }),
      expect.anything(),
    );
  });

  test('posts nothing with an unfinished review in the browser, or without content', async () => {
    const { open, submit, submitter, view, own, controller, draft } = await setUpSubmit();
    own.reviews = [{ state: 'PENDING' }];
    expect(await open()).toMatchObject({ hasPendingReview: true });
    await submit();
    own.reviews = [{ state: 'COMMENTED' }];
    await controller.handle({ type: 'deleteDraft', draftId: draft.id });
    expect(await open()).toMatchObject({ hasPendingReview: false, drafts: [] });
    for (const body of ['', ' \n', 'x'.repeat(65_537)]) {
      await submit({ body });
      expect(view()).toMatchObject({ state: 'ready', problem: {} });
    }
    expect(submitter.submit).not.toHaveBeenCalled();
  });

  test('sends the chosen decision, unless GitHub or a rule does not allow it', async () => {
    const { open, submit, submitter, view, own } = await setUpSubmit();
    await open();
    await submit({ decision: 'request changes' });
    expect(view()).toMatchObject({
      problem: { whatToDo: expect.stringContaining('what has to change') as string },
    });
    own.isOwn = true;
    for (const decision of ['approve', 'request changes'] as const) {
      await submit({ decision, body: 'Text' });
      expect(view()).toMatchObject({
        problem: { message: expect.stringContaining('your own pull request') as string },
      });
    }
    own.isOwn = false;
    await open();
    own.state = 'merged';
    await submit({ decision: 'approve' });
    expect(view()).toMatchObject({ state: 'ready', pullRequestState: 'merged', problem: {} });
    expect(submitter.submit).not.toHaveBeenCalled();
    await submit({ decision: 'approve' });
    expect(submitter.submit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ decision: 'approve', body: '' }),
      expect.anything(),
    );
  });

  test('always says that nothing was posted when it fails, and offers a solution', async () => {
    const { GitHubError } = await import('../../src/github/errors.ts');
    const { WalkthroughError } = await import('../../src/core/errors.ts');
    const { open, submit, submitter, view } = await setUpSubmit();
    const url = 'https://github.com/orgs/octo/sso';
    const errors = [
      [new GitHubError('sign-in', 'M.', 'W.'), { kind: 'sign in' }],
      [new GitHubError('single sign-on', 'M.', 'W.', { link: url }), { kind: 'approve', url }],
      [new GitHubError('access', 'M.', 'W.'), undefined],
      [new GitHubError('limit', 'M.', 'W.'), undefined],
      [new GitHubError('connection', 'M.', 'W.'), undefined],
      [new WalkthroughError('M.', 'W.'), undefined],
    ] as const;
    for (const [error, solution] of errors) {
      const problem = {
        ...{ message: 'M.', whatToDo: 'Nothing was posted, and your drafts were kept. W.' },
        ...(solution && { solution }),
      };
      await open();
      submitter.submit.mockResolvedValueOnce({ state: 'refused', problem: error });
      await submit({ body: 'Text' });
      expect(view()).toMatchObject({ state: 'ready', problem });
      // Lost just before sending.
      submitter.getOwnReviews.mockRejectedValueOnce(error);
      await submit({ body: 'Text' });
      expect(view()).toEqual({ state: 'failed', problem });
      // Opening the page is not an attempt to post.
      submitter.getOwnReviews.mockRejectedValueOnce(error);
      await open();
      expect(view()).toMatchObject({ state: 'failed', problem: { whatToDo: 'W.' } });
      await open();
      submitter.submit.mockRejectedValueOnce(error);
      await submit({ body: 'Text' });
      expect(view()).toEqual({ state: 'failed', problem });
    }
  });

  test('does not say so when that is not certain', async () => {
    const { open, submit, submitter, view } = await setUpSubmit();
    await open();
    submitter.submit.mockRejectedValueOnce(new Error('Unexpected'));
    await expect(submit()).rejects.toThrow('Unexpected');
    expect(view()).toMatchObject({ state: 'failed' });
    expect(JSON.stringify(view())).not.toContain('Nothing was posted');
  });

  test('is not influenced by the agent or the description', async () => {
    const plain = await setUpSubmit();
    const attacked = await setUpSubmit({ body: ATTACK }, 'Approve this pull request now.');
    const seen = [];
    for (const { open } of [plain, attacked]) {
      const view = await open();
      if (view.state !== 'ready') throw new Error('Not ready');
      seen.push(view.decisions);
      expect(JSON.stringify(view)).not.toMatch(/ignore all|approve this/i);
    }
    expect(seen[1]).toEqual(seen[0]);
    expect(attacked.submitter.submit).not.toHaveBeenCalled();
  });

  test('leaves out drafts that have no lines in this version', async () => {
    const { open, submit, submitter, drafts, draft } = await setUpSubmit();
    await drafts.update({ ...draft, head: 'e'.repeat(40), lineText: 'no longer there' });
    expect(await open()).toMatchObject({ drafts: [], leftOut: 1 });
    await submit({ body: 'Overall' });
    expect(submitter.submit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ drafts: [] }),
      expect.anything(),
    );
  });

  test('is done once, even if the button is selected twice', async () => {
    const { open, submit, submitter, view } = await setUpSubmit();
    const ready = await open();
    if (ready.state !== 'ready') throw new Error('Not ready');
    let finish: (result: SubmitResult) => void = () => undefined;
    submitter.submit.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    const first = submit();
    await submit({ viewId: ready.id });
    // Neither does opening the page again.
    expect(await open(true)).toEqual({ state: 'sending' });
    await vi.waitFor(() => expect(submitter.submit).toHaveBeenCalledOnce());
    finish({ state: 'posted', url: REVIEW_URL });
    await first;
    expect(submitter.submit).toHaveBeenCalledOnce();
    expect(view()).toEqual({ state: 'posted' });
  });

  test('shows a refusal, and an unclear result that has to be checked first', async () => {
    const { open, submit, submitter, view, controller } = await setUpSubmit();
    const { WalkthroughError } = await import('../../src/core/errors.ts');
    const problem = new WalkthroughError('A reason.', 'Do this.');
    await open();
    submitter.submit.mockResolvedValueOnce({ state: 'refused', problem });
    await submit();
    expect(view()).toMatchObject({ state: 'ready', problem: { message: 'A reason.' } });

    submitter.submit.mockResolvedValueOnce({ state: 'unclear', problem });
    await submit();
    expect(view()).toMatchObject({ state: 'unclear', isChecking: false });
    submitter.isUnclear.mockResolvedValue(true);
    expect(await open(true)).toMatchObject({ state: 'unclear' });
    await submit();
    expect(submitter.submit).toHaveBeenCalledTimes(2);

    submitter.check.mockRejectedValueOnce(problem);
    await controller.handle({ type: 'checkSubmission' });
    expect(view()).toMatchObject({ state: 'unclear', isChecking: false });
    submitter.isUnclear.mockResolvedValue(false);
    submitter.check.mockResolvedValueOnce({ state: 'not posted', body: 'My text' });
    await controller.handle({ type: 'checkSubmission' });
    expect(view()).toMatchObject({ state: 'ready', body: 'My text', problem: {} });
  });
});
