import { expect, test, vi } from 'vitest';
import { git } from '../fixtures/sample-repo.ts';
import { TOKEN } from '../github/scripted-github.ts';
import { ATTACK, COMMENT, setUp } from './pull-request-setup.ts';

test('shows the details, and sends nothing before Start', async () => {
  const { controller, run, last } = await setUp();
  await controller.handle({ type: 'ready' });
  expect(last('showStart')?.start).toMatchObject({
    title: 'Pull request #7',
    pullRequest: {
      title: 'Limit uploads',
      description: 'The server rejects larger batches.',
      author: 'sam',
      state: 'open',
      baseBranch: 'main',
      headBranch: 'sam:feature',
      hasNewerVersion: false,
    },
  });
  expect(run).not.toHaveBeenCalled();
});

test('compares the totals with GitHub', async () => {
  const files = { changed_files: 9 };
  const different = await setUp({ answer: files });
  await different.controller.handle({ type: 'ready' });
  expect(different.last('showStart')!.start.pullRequest).toMatchObject({
    totals: { files: 9 },
    differentTotals: { files: 2 },
  });
});

test('gives the agent the title and description, but never comments or the token', async () => {
  const { controller, start, run, last, summaries, saved, requests } = await setUp({
    answer: { body: `Because of the server. ${ATTACK}` },
  });
  await controller.handle({ type: 'ready' });
  await vi.waitFor(() => expect(last('comments')?.comments.state).toBe('loaded'));
  await start();
  const [{ instructions, material }] = run.mock.calls[0]!;
  expect(material).toMatch(/<pull-request-title-(\w+)>\nLimit uploads\n<\/pull-request-title-\1>/);
  expect(material).toContain('Because of the server.');
  // Its own closing tag has no random part, so it stays inside the description.
  expect(material.match(/<\/pull-request-description-\w+>/g)).toHaveLength(1);
  expect(material.search(/<\/pull-request-description-\w+>/)).toBeGreaterThan(
    material.indexOf(ATTACK),
  );
  expect(instructions).not.toContain(ATTACK);
  expect(`${instructions}${material}`).not.toContain(COMMENT);
  expect(`${instructions}${material}`).not.toContain(TOKEN);

  expect(requests.length).toBeGreaterThan(0);
  expect(saved()).toHaveLength(1);
  expect(saved().join()).not.toContain(TOKEN);
  expect(saved().join()).not.toContain(COMMENT);
  const log = JSON.stringify(summaries);
  for (const text of ['Limit uploads', 'octo', 'src/', TOKEN]) expect(log).not.toContain(text);
});

test('leaves out what the reviewer leaves out, and an empty description', async () => {
  const chosen = await setUp();
  await chosen.start({ useTitle: false, useDescription: false });
  expect(chosen.run.mock.calls[0]![0].material).not.toContain('pull-request-');

  const empty = await setUp({ answer: { body: null } });
  await empty.start();
  const { material } = empty.run.mock.calls[0]![0];
  expect(material).toContain('<pull-request-title-');
  expect(material).not.toContain('pull-request-description');
});

test('asks which version to use when there are new commits at Start', async () => {
  const { start, run, last, controller } = await setUp({
    access: { hasNewCommits: () => Promise.resolve(true) },
  });
  await controller.handle({ type: 'ready' });
  await start();
  expect(run).not.toHaveBeenCalled();
  expect(controller.isOnStartScreen).toBe(true);
  expect(last('showStart')?.start.pullRequest?.hasNewerVersion).toBe(true);

  await start({ useOlderVersion: true });
  expect(run).toHaveBeenCalledOnce();
  expect(last('showWalkthrough')?.walkthrough.newCommits).toBe('found');
});

test('closes when it is cancelled during that check', async () => {
  let finish: (isNewer: boolean) => void = () => undefined;
  const { start, run, controller, close } = await setUp({
    access: { hasNewCommits: () => new Promise((resolve) => (finish = resolve)) },
  });
  await controller.handle({ type: 'ready' });
  const starting = start();
  await vi.waitFor(() => expect(controller.isOnStartScreen).toBe(false));
  await controller.handle({ type: 'cancel' });
  await vi.waitFor(() => {
    finish(false);
    return expect(close).toHaveBeenCalled();
  });
  await starting;
  expect(run).not.toHaveBeenCalled();
});

test('can be read completely after the download is deleted', async () => {
  const { start, reopen, open, last } = await setUp();
  await start({}, ['README.md']);
  const reopened = await reopen();
  await vi.waitFor(() => expect(last('stepChanged')?.step.files).toHaveLength(1));
  expect(last('newCommits')?.newCommits).toBe('none');
  await reopened.handle({
    type: 'openInEditor',
    stepId: 's1',
    path: 'src/limit.ts',
    target: 'comparison',
  });
  expect(open.mock.calls[0]![0]).toMatchObject({ path: 'src/limit.ts', before: null });
  expect(open.mock.calls[0]![0].after).toContain('export');
});

test('keeps the earlier version of changed files, and the code of files that were left out', async () => {
  const { start, store, repo } = await setUp();
  await start({}, ['README.md']);
  const [saved] = (await store.list()).walkthroughs;
  const { review } = await store.load(saved!.id);
  expect(review.before?.get('README.md')).toBe(git(repo, 'show', 'main~1:README.md'));
  expect(review.contents.get('README.md')).toBe(git(repo, 'show', 'feature:README.md'));
  const readme = review.changeSet.files.find((file) => file.newPath === 'README.md')!;
  expect(readme.status.state).toBe('excluded');
  expect(readme.blocks.flatMap(({ lines }) => lines).length).toBeGreaterThan(0);
});

test('can be read without a connection', async () => {
  const { start, reopen, last } = await setUp({ isOffline: true });
  await start();
  const { GitHubError } = await import('../../src/github/errors.ts');
  const reopened = await reopen();
  await vi.waitFor(() => expect(last('comments')?.comments.state).toBe('failed'));
  expect(last('showWalkthrough')?.walkthrough.steps).toHaveLength(1);
  await reopened.handle({ type: 'visitStep', stepId: 's1' });
  expect(last('stateChanged')?.visited).toEqual(['s1']);

  const offline = await setUp({
    access: {
      hasNewCommits: () => Promise.reject(new GitHubError('connection', 'No connection.', 'Wait.')),
    },
  });
  await offline.start();
  expect(offline.run).toHaveBeenCalledOnce();
  expect(offline.last('showWalkthrough')?.walkthrough.newCommits).toBe('unknown');
});

test('does not change the open repository', async () => {
  const { repo, start, controller } = await setUp();
  const state = () => [git(repo, 'status', '--porcelain'), git(repo, 'for-each-ref')];
  const before = state();
  await controller.handle({ type: 'ready' });
  await start();
  expect(state()).toEqual(before);
});

test('continues after signing in, and only loads what had failed', async () => {
  const { GitHubError } = await import('../../src/github/errors.ts');
  const signedOut = new GitHubError('sign-in', 'Signed out.', 'Sign in.');
  const answers = { threads: [], isComplete: true };
  const loadThreads = vi.fn(() => Promise.resolve(answers));
  const signIn = vi.fn(() => Promise.resolve());
  const getOwnReviews = vi.fn(() => Promise.reject(signedOut));
  const isUnclear = () => Promise.resolve(false);
  const submitter = { isUnclear, getOwnReviews, submit: vi.fn(), check: vi.fn() };
  loadThreads.mockRejectedValueOnce(signedOut);
  const { controller, last } = await setUp({ access: { loadThreads, signIn, submitter } });
  await controller.handle({ type: 'ready' });
  await vi.waitFor(() =>
    expect(last('comments')?.comments).toMatchObject({
      state: 'failed',
      problem: { solution: { kind: 'sign in' } },
    }),
  );

  signIn.mockRejectedValueOnce(signedOut);
  await controller.handle({ type: 'signIn' });
  expect(last('comments')?.comments.state).toBe('failed');
  await controller.handle({ type: 'signIn' });
  expect(last('comments')?.comments.state).toBe('loaded');
  // The submit page was never opened.
  expect(getOwnReviews).not.toHaveBeenCalled();

  await controller.handle({ type: 'openSubmit', isNew: false });
  await controller.handle({ type: 'signIn' });
  expect(getOwnReviews).toHaveBeenCalledTimes(2);
  await controller.handle({ type: 'loadComments' });
  expect(loadThreads).toHaveBeenCalledTimes(2);
});
