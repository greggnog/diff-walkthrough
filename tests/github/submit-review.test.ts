import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import type { DraftComment } from '../../src/core/pull-request-review/model.ts';
import { DraftStore } from '../../src/core/store/draft-store.ts';
import { SubmissionStore } from '../../src/core/store/submission-store.ts';
import { GitHubClient, type GitHubSession } from '../../src/github/client.ts';
import { ReviewSubmitter, type NewReview } from '../../src/github/submit-review.ts';
import {
  failure,
  GRAPHQL,
  HEAD,
  json,
  link,
  ownReviewsAnswer,
  postedAnswer,
  reviewAnswer,
  scriptedGitHub,
  TOKEN,
} from './scripted-github.ts';

const draft = (id: number, more: Partial<DraftComment> = {}): DraftComment => ({
  id: `00000000-0000-4000-8000-00000000000${id}`,
  ...link,
  head: HEAD,
  location: { path: 'src/limit.ts', side: 'after', startLine: 5, line: 5 },
  lineText: 'x',
  body: `Comment ${id}`,
  updatedAt: '2026-01-03T09:00:00.000Z',
  ...more,
});
const refusal = (type: string | undefined, message?: string) =>
  json({ data: { addPullRequestReview: null }, errors: [{ type, message }] });
/** Long enough after the attempt to be sure. */
const LATER = { time: '2026-01-03T10:01:30Z' };

async function setUp(answers: (Response | Error)[], chosen = [draft(1)]) {
  const folder = mkdtempSync(join(tmpdir(), 'diff-walkthrough-submit-'));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  const { sendRequest, requests } = scriptedGitHub({ [GRAPHQL]: answers });
  const session: GitHubSession = { token: TOKEN, account: 'octocat' };
  const client = new GitHubClient(() => Promise.resolve({ ...session }), sendRequest);
  const drafts = new DraftStore(join(folder, 'drafts'));
  for (const item of chosen) await drafts.add(item);
  /** As in another window, or after a restart. */
  const open = () =>
    new ReviewSubmitter({
      client,
      submissions: new SubmissionStore(join(folder, 'submissions')),
      drafts,
    });
  const review: NewReview = {
    ...{ link, pullRequestId: 'PR_1', head: HEAD, decision: 'comment', body: 'Overall' },
    drafts: chosen.map((item) => ({ draft: item, location: item.location })),
  };
  const submitter = open();
  const submit = async () => submitter.submit(review, await submitter.getOwnReviews(link, 'PR_1'));
  const changes = () => requests.filter(({ body }) => body?.includes('mutation'));
  const draftCount = async () => (await drafts.list()).drafts.length;
  const recordFiles = () => {
    const names = readdirSync(folder).includes('submissions')
      ? readdirSync(join(folder, 'submissions'))
      : [];
    return names.map((name) => join(folder, 'submissions', name));
  };
  return {
    ...{ submitter, open, submit, review, requests, changes, session },
    ...{ drafts, draftCount, recordFiles },
  };
}

test('posts everything in one request, about the version that was read', async () => {
  const range = draft(2, {
    location: { path: 'old.ts', side: 'before', startLine: 3, line: 7 },
  });
  const { submit, changes, draftCount, recordFiles, session } = await setUp(
    [ownReviewsAnswer(), postedAnswer()],
    [draft(1), range],
  );
  session.account = 'Octocat';
  expect(await submit()).toEqual({ state: 'posted', url: reviewAnswer().url });
  expect(changes()).toHaveLength(1);
  const { variables } = JSON.parse(changes()[0]!.body!) as { variables: unknown };
  expect(variables).toEqual({
    input: {
      pullRequestId: 'PR_1',
      commitOID: HEAD,
      event: 'COMMENT',
      body: 'Overall',
      threads: [
        { path: 'src/limit.ts', side: 'RIGHT', line: 5, body: 'Comment 1' },
        {
          ...{ path: 'old.ts', side: 'LEFT', line: 7, body: 'Comment 2' },
          ...{ startLine: 3, startSide: 'LEFT' },
        },
      ],
    },
  });
  expect(await draftCount()).toBe(0);
  expect(recordFiles()).toEqual([]);
});

test.each([
  ['a wrong line', refusal('UNPROCESSABLE', 'Line could not be resolved'), 'could not be resolved'],
  ['no reason', refusal('UNPROCESSABLE', ''), 'gave no reason'],
  ['no permission', refusal('FORBIDDEN', 'Resource protected'), 'Resource protected'],
  ['an old sign-in', failure(401), 'sign-in'],
  ['a limit', failure(403, { 'retry-after': '60' }), 'limiting'],
])('keeps the drafts when GitHub refuses because of %s', async (_reason, answer, message) => {
  const { submit, submitter, changes, draftCount } = await setUp([ownReviewsAnswer(), answer]);
  const result = await submit();
  expect(result).toMatchObject({ state: 'refused' });
  expect('problem' in result && result.problem?.message).toContain(message);
  expect(await draftCount()).toBe(1);
  expect(changes()).toHaveLength(1);
  expect(await submitter.isUnclear(link)).toBe(false);
});

test.each([
  ['approve', 'APPROVE', 'APPROVED'],
  ['request changes', 'REQUEST_CHANGES', 'CHANGES_REQUESTED'],
] as const)('sends the decision "%s", and finds it again', async (decision, event, state) => {
  for (const found of [state, 'DISMISSED']) {
    const answers = [
      ownReviewsAnswer(),
      new TypeError('fetch failed'),
      // Another decision is never taken for this one.
      ownReviewsAnswer([reviewAnswer({ id: 'R_2' })]),
      ownReviewsAnswer([reviewAnswer({ state: found })]),
    ];
    const { submitter, review, changes } = await setUp(answers);
    const own = await submitter.getOwnReviews(link, 'PR_1');
    await submitter.submit({ ...review, decision }, own);
    const { variables } = JSON.parse(changes()[0]!.body!) as { variables: { input: object } };
    expect(variables.input).toMatchObject({ event });
    expect(await submitter.check(link, 'PR_1')).toMatchObject({ state: 'unclear' });
    expect(await submitter.check(link, 'PR_1')).toMatchObject({ state: 'posted' });
  }
});

test.each([
  [{}, 'open'],
  [{ isDraft: true }, 'draft'],
  [{ state: 'CLOSED', isDraft: true }, 'closed'],
  [{ state: 'MERGED' }, 'merged'],
])('reads the current state %o', async (answer, state) => {
  const { submitter } = await setUp([ownReviewsAnswer([], { ...answer, viewerDidAuthor: true })]);
  expect(await submitter.getOwnReviews(link, 'PR_1')).toMatchObject({ state, isOwn: true });
});

test('names the approval page if the organization wants its own sign-in', async () => {
  const url = 'https://github.com/orgs/octo/sso';
  const answer = refusal('FORBIDDEN', 'Resource protected by organization SAML enforcement.');
  answer.headers.set('x-github-sso', `required; url=${url}`);
  const { submit, submitter } = await setUp([ownReviewsAnswer(), answer, answer]);
  const problem = { failure: 'single sign-on', link: url };
  expect(await submit()).toMatchObject({ state: 'refused', problem });
  await expect(submitter.getOwnReviews(link, 'PR_1')).rejects.toMatchObject(problem);
});

test('sends nothing after the account has changed', async () => {
  const { submitter, review, session, changes } = await setUp([ownReviewsAnswer()]);
  const own = await submitter.getOwnReviews(link, 'PR_1');
  session.account = 'someone-else';
  expect(await submitter.submit(review, own)).toMatchObject({ state: 'refused' });
  expect(changes()).toEqual([]);
});

const UNCLEAR: [string, Response | Error][] = [
  ['a lost connection', new TypeError('fetch failed')],
  ['a server error', failure(502)],
  ['an answer that is cut off', new Response('{"data":{"addPull')],
  ['an internal time limit at GitHub', refusal(undefined, 'Something went wrong')],
  ['a different answer', json({ data: {} })],
];

describe.each(UNCLEAR)('after %s', (_reason, answer) => {
  test('it is sent only once, and finds the review that was posted', async () => {
    const own = ownReviewsAnswer([reviewAnswer()], LATER);
    const { submit, submitter, open, changes, draftCount } = await setUp([
      ownReviewsAnswer([reviewAnswer({ id: 'R_0' })]),
      answer,
      own,
    ]);
    expect(await submit()).toMatchObject({ state: 'unclear' });
    expect(changes()).toHaveLength(1);
    expect(await draftCount()).toBe(1);
    expect(await submitter.isUnclear(link)).toBe(true);
    // Also after VS Code was closed.
    expect(await open().check(link, 'PR_1')).toEqual({ state: 'posted', url: reviewAnswer().url });
    expect(await draftCount()).toBe(0);
    expect(await submitter.isUnclear(link)).toBe(false);
    expect(changes()).toHaveLength(1);
  });

  test('it can be submitted again only once it is certain that nothing was posted', async () => {
    const before = [reviewAnswer({ id: 'R_0' })];
    const { submit, submitter, changes, draftCount } = await setUp([
      ownReviewsAnswer(before),
      answer,
      ownReviewsAnswer(before, { time: '2026-01-03T10:00:40Z' }),
      ownReviewsAnswer(before, LATER),
      ownReviewsAnswer(before, LATER),
      postedAnswer(),
    ]);
    await submit();
    // Too early: the same text was posted before, but that is another review.
    expect(await submitter.check(link, 'PR_1')).toMatchObject({ state: 'unclear' });
    expect(await submitter.isUnclear(link)).toBe(true);
    expect(await submitter.check(link, 'PR_1')).toEqual({ state: 'not posted', body: 'Overall' });
    expect(await draftCount()).toBe(1);
    expect(changes()).toHaveLength(1);
    expect(await submit()).toMatchObject({ state: 'posted' });
  });
});

test('ends a request that never answers, and treats it as unclear', async () => {
  const limit = new AbortController();
  vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
  onTestFinished(() => void vi.restoreAllMocks());
  const { submitter, review } = await setUp([ownReviewsAnswer()]);
  const own = await submitter.getOwnReviews(link, 'PR_1');
  const client = new GitHubClient(
    () => Promise.resolve({ token: TOKEN, account: 'octocat' }),
    () => {
      setTimeout(() => limit.abort(new DOMException('Too slow', 'TimeoutError')));
      return new Promise(() => undefined);
    },
  );
  const { head, decision, body, pullRequestId } = review;
  const sending = client.submitReview({
    ...{ account: own.account, head, decision, body, pullRequestId, comments: [] },
  });
  await expect(sending).rejects.toMatchObject({ failure: 'unclear' });
});

test('stays unclear while GitHub cannot be asked, or another account is signed in', async () => {
  const { submit, submitter, session, draftCount } = await setUp([
    ownReviewsAnswer(),
    new TypeError('fetch failed'),
    failure(503),
    ownReviewsAnswer([], { ...LATER, login: 'someone-else' }),
  ]);
  await submit();
  await expect(submitter.check(link, 'PR_1')).rejects.toThrow('GitHub could not answer');
  session.account = 'someone-else';
  await expect(submitter.check(link, 'PR_1')).rejects.toThrow('sent as octocat');
  expect(await submitter.isUnclear(link)).toBe(true);
  expect(await draftCount()).toBe(1);
});

test('neither posts nor gives up when the address leads to another pull request', async () => {
  const other = ownReviewsAnswer([], { ...LATER, id: 'PR_2' });
  const wrong = await setUp([other]);
  await expect(wrong.submit()).rejects.toThrow('not the pull request that you read');
  expect(wrong.changes()).toEqual([]);

  const { submit, submitter } = await setUp([
    ownReviewsAnswer(),
    new TypeError('fetch failed'),
    other,
  ]);
  await submit();
  // An empty list there says nothing about the review that was sent.
  await expect(submitter.check(link, 'PR_1')).rejects.toThrow('not the pull request');
  expect(await submitter.isUnclear(link)).toBe(true);
});

test('two windows cannot post at the same time', async () => {
  const { submitter, open, review, changes } = await setUp([ownReviewsAnswer(), postedAnswer()]);
  const own = await submitter.getOwnReviews(link, 'PR_1');
  // Names on GitHub ignore case.
  const other = { ...review, link: { ...link, owner: 'OCTO' } };
  const results = await Promise.all([submitter.submit(review, own), open().submit(other, own)]);
  expect(results.map(({ state }) => state).sort()).toEqual(['posted', 'unclear']);
  expect(changes()).toHaveLength(1);
});

test('keeps a draft that was edited while the result was unclear', async () => {
  const { submit, submitter, drafts } = await setUp(
    [
      ownReviewsAnswer(),
      new TypeError('fetch failed'),
      ownReviewsAnswer([reviewAnswer({ comments: { totalCount: 2 } })], LATER),
    ],
    [draft(1), draft(2)],
  );
  await submit();
  await drafts.update(draft(2, { body: 'Better', updatedAt: '2026-01-03T10:00:30.000Z' }));
  expect(await submitter.check(link, 'PR_1')).toMatchObject({ state: 'posted' });
  expect((await drafts.list()).drafts).toMatchObject([{ body: 'Better' }]);
});

test('an attempt whose record was not finished was never sent', async () => {
  const { submit, submitter, recordFiles, requests } = await setUp([
    ownReviewsAnswer(),
    new TypeError('fetch failed'),
  ]);
  await submit();
  const [file] = recordFiles();
  expect(readFileSync(file!, 'utf8')).not.toContain(TOKEN);
  writeFileSync(file!, '{"owner":"oc');
  const sent = requests.length;
  expect(await submitter.check(link, 'PR_1')).toEqual({ state: 'not posted', body: '' });
  expect(requests).toHaveLength(sent);
});

test('there is only one changing request in the whole extension', () => {
  const files = readdirSync('src', { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.tsx?$/.test(name))
    .map((name) => readFileSync(join('src', name), 'utf8'));
  const found = (pattern: RegExp) => files.flatMap((text) => text.match(pattern) ?? []);
  expect(found(/\bmutation\b/g)).toHaveLength(1);
  expect(found(/addPullRequestReview\(/g)).toHaveLength(1);
  expect(found(/method: '(?!POST)\w+'/g)).toEqual([]);
  expect(found(/api\.github\.com/g)).toHaveLength(1);
});
