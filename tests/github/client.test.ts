import { describe, expect, test, vi } from 'vitest';
import { GitHubClient } from '../../src/github/client.ts';
import { GitHubError } from '../../src/github/errors.ts';
import {
  BASE,
  commentAnswer,
  COMMITS,
  COMPARE,
  failure,
  getSession,
  GRAPHQL,
  HEAD,
  json,
  link,
  MERGE_BASE,
  PULL,
  pullRequestAnswer,
  scriptedGitHub,
  threadAnswer,
  threadsAnswer,
  TOKEN,
} from './scripted-github.ts';

type Answers = Parameters<typeof scriptedGitHub>[0];

function connect(answers: Answers, session = getSession) {
  const { sendRequest, requests } = scriptedGitHub(answers);
  return { client: new GitHubClient(session, sendRequest), requests };
}

async function details(changes?: Record<string, unknown>) {
  return connect({ [PULL]: json(pullRequestAnswer(changes)) }).client.getPullRequest(link);
}

/** The failure, without letting a wrong kind of error pass. */
async function failureOf(answers: Answers, session = getSession): Promise<GitHubError> {
  const error: unknown = await connect(answers, session)
    .client.getPullRequest(link)
    .catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(GitHubError);
  expect(`${String(error)} ${(error as GitHubError).whatToDo}`).not.toContain(TOKEN);
  return error as GitHubError;
}

describe('a pull request', () => {
  test('is read with the details to show', async () => {
    expect(await details()).toEqual({
      link,
      base: BASE,
      head: HEAD,
      commitCount: 1,
      pullRequest: {
        id: 'PR_1',
        url: 'https://github.com/octo/uploads/pull/7',
        title: 'Limit uploads',
        description: 'The server rejects larger batches.',
        author: 'sam',
        state: 'open',
        baseBranch: 'main',
        headBranch: 'feature',
        totals: { files: 2, addedLines: 3, removedLines: 1 },
      },
    });
  });

  test.each([
    [{ draft: true }, 'draft'],
    [{ state: 'closed' }, 'closed'],
    [{ state: 'closed', merged: true }, 'merged'],
  ])('with %j is %s', async (changes, state) => {
    expect((await details(changes)).pullRequest.state).toBe(state);
  });

  test('can have no description, no author, and a deleted fork', async () => {
    const head = { ref: 'fix', sha: HEAD, repo: null, user: null };
    const { pullRequest } = await details({ body: null, user: null, head });
    expect(pullRequest).toMatchObject({
      description: '',
      author: '',
      headBranch: 'deleted fork:fix',
    });
  });

  test('from a fork names its owner', async () => {
    const repo = { name: 'uploads', owner: { login: 'sam' } };
    const { pullRequest } = await details({ head: { ref: 'main', sha: HEAD, repo } });
    expect(pullRequest.headBranch).toBe('sam:main');
  });

  test('in a renamed repository is followed, and gets its current name', async () => {
    const moved = 'https://api.github.com/repositories/1/pulls/7';
    const repo = { name: 'new-name', owner: { login: 'octo' } };
    const { client, requests } = connect({
      [PULL]: failure(301, { location: moved }),
      '/repositories/1/pulls/7': json(
        pullRequestAnswer({ base: { ref: 'main', sha: BASE, repo } }),
      ),
    });
    expect((await client.getPullRequest(link)).link.repo).toBe('new-name');
    expect(requests).toHaveLength(2);
  });

  test('is not followed to another host, so the token stays with GitHub', async () => {
    const { client, requests } = connect({
      [PULL]: failure(302, { location: 'https://api.github.com.example.org/x' }),
    });
    await expect(client.getPullRequest(link)).rejects.toThrow('not in the expected form');
    expect(requests).toHaveLength(1);
  });
});

test('signs in with the token, and reads public pull requests without one', async () => {
  const signedIn = connect({ [PULL]: json(pullRequestAnswer()) });
  await signedIn.client.getPullRequest(link);
  expect(signedIn.requests[0]!.headers.get('authorization')).toBe(`Bearer ${TOKEN}`);
  expect(signedIn.requests[0]!.url).not.toContain(TOKEN);

  const anonymous = connect({ [PULL]: json(pullRequestAnswer()) }, () =>
    Promise.resolve(undefined),
  );
  await anonymous.client.getPullRequest(link);
  expect(anonymous.requests[0]!.headers.has('authorization')).toBe(false);
});

test('reads the merge base', async () => {
  const { client } = connect({ [COMPARE]: json({ merge_base_commit: { sha: MERGE_BASE } }) });
  expect(await client.getMergeBase(await details())).toBe(MERGE_BASE);
});

test('says how many commit messages GitHub leaves out', async () => {
  const page = (size: number) =>
    json(Array.from({ length: size }, () => ({ sha: HEAD, commit: { message: 'Work\n' } })));
  const { client, requests } = connect({
    [`${COMMITS}?per_page=100&page=1`]: page(100),
    [`${COMMITS}?per_page=100&page=2`]: page(100),
    [`${COMMITS}?per_page=100&page=3`]: page(50),
  });
  const { commits, missing } = await client.getCommits(await details({ commits: 300 }));
  expect(commits).toHaveLength(250);
  expect(commits[0]).toEqual({ sha: HEAD, message: 'Work' });
  expect(missing).toBe(50);
  expect(requests).toHaveLength(3);
});

describe('a failure', () => {
  test('to find it names the account and both possible reasons', async () => {
    const error = await failureOf({ [PULL]: failure(404) });
    expect(error.failure).toBe('access');
    expect(error.message).toMatch(/octocat.*may not exist/);
    expect(error.whatToDo).toContain('organization');
  });

  test('to sign in asks for it again', async () => {
    expect((await failureOf({ [PULL]: failure(401) })).failure).toBe('sign-in');
  });

  test('because of single sign-on links to the approval page, but only on GitHub', async () => {
    const withLink = (url: string) =>
      failureOf({ [PULL]: failure(403, { 'x-github-sso': `required; url=${url}` }) });
    const page = 'https://github.com/orgs/octo/sso?authorization_request=x';
    expect(await withLink(page)).toMatchObject({ failure: 'single sign-on', link: page });
    expect((await withLink('https://example.org/sso')).link).toBeUndefined();
  });

  test.each([
    [429, { 'retry-after': '90' }, 'in about 2 minutes'],
    [403, { 'x-ratelimit-remaining': '0' }, 'in a few minutes'],
    [403, { 'retry-after': '30' }, 'in a minute'],
  ])('because of a limit (%i, %j) says when to try again', async (status, headers, when) => {
    const error = await failureOf({ [PULL]: failure(status, headers) });
    expect(error.failure).toBe('limit');
    expect(error.whatToDo).toContain(when);
  });

  test('to connect is tried once more', async () => {
    const lost = new TypeError('fetch failed');
    const { client } = connect({ [PULL]: [lost, json(pullRequestAnswer())] });
    await expect(client.getPullRequest(link)).resolves.toBeDefined();
    const { client: offline, requests } = connect({ [PULL]: lost });
    await expect(offline.getPullRequest(link)).rejects.toMatchObject({ failure: 'connection' });
    expect(requests).toHaveLength(2);
  });

  test.each([
    ['text', new Response('<html>')],
    ['a list', json([])],
    ['a wrong ID', json(pullRequestAnswer({ head: { ref: 'x', sha: '--all', repo: null } }))],
    [
      'a wrong name',
      json(
        pullRequestAnswer({
          base: { ref: 'main', sha: BASE, repo: { name: '..', owner: { login: 'octo' } } },
        }),
      ),
    ],
    ['a server problem', failure(502)],
  ])('is reported for %s instead of an answer', async (_name, answer) => {
    expect((await failureOf({ [PULL]: answer })).failure).toBe('unexpected answer');
  });

  test('is not reported after cancelling', async () => {
    const { client, requests } = connect({ [PULL]: json(pullRequestAnswer()) });
    const signal = AbortSignal.abort();
    await expect(client.getPullRequest(link, signal)).rejects.toHaveProperty('name', 'AbortError');
    expect(requests).toHaveLength(1);
  });

  // VS Code's own fetch ignores the signal while it looks up certificates.
  describe('of a request that never ends and ignores its signal', () => {
    const neverEnds = () => {
      const sendRequest = vi.fn(() => new Promise<Response>(() => undefined));
      return { client: new GitHubClient(getSession, sendRequest), sendRequest };
    };

    test('is reported after the time limit, without waiting again', async () => {
      const limit = new AbortController();
      const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
      try {
        const { client, sendRequest } = neverEnds();
        const result = client.getPullRequest(link);
        limit.abort(new DOMException('Too slow', 'TimeoutError'));
        await expect(result).rejects.toMatchObject({ failure: 'connection' });
        expect(sendRequest).toHaveBeenCalledTimes(1);
      } finally {
        timeout.mockRestore();
      }
    });

    test('does not keep Cancel from working', async () => {
      const { client, sendRequest } = neverEnds();
      const cancel = new AbortController();
      const result = client.getPullRequest(link, cancel.signal);
      await vi.waitFor(() => {
        expect(sendRequest).toHaveBeenCalled();
      });
      cancel.abort();
      await expect(result).rejects.toHaveProperty('name', 'AbortError');
      expect(sendRequest).toHaveBeenCalledTimes(1);
    });
  });
});

describe('existing comments', () => {
  const load = async (...answers: Response[]) => {
    const { client, requests } = connect({ [GRAPHQL]: answers });
    return { ...(await client.getThreads(link, HEAD)), requests };
  };
  const loadOne = async (changes: Record<string, unknown>, head?: string) =>
    (await load(threadsAnswer([threadAnswer(changes)], head))).threads[0]!;

  test('are read with their place and text', async () => {
    const { threads, isComplete, requests } = await load(threadsAnswer([threadAnswer()]));
    expect(isComplete).toBe(true);
    expect(threads).toEqual([
      {
        path: 'src/limit.ts',
        isResolved: false,
        isOutdated: false,
        location: { side: 'after', startLine: 5, line: 5 },
        comments: [
          { author: 'kim', time: '2026-12-01T10:00:00Z', text: 'Why 100?', isPending: false },
        ],
        missingComments: 0,
      },
    ]);
    expect(requests[0]!.method).toBe('POST');
    const { query, variables } = JSON.parse(requests[0]!.body!) as Record<string, unknown>;
    expect(query).toMatch(/^query /);
    expect(variables).toEqual({ ...link, after: null });
  });

  test('can cover several lines, or removed ones', async () => {
    const removed = { diffSide: 'LEFT', startDiffSide: 'LEFT', startLine: 3 };
    expect((await loadOne(removed)).location).toEqual({ side: 'before', startLine: 3, line: 5 });
    const mixed = await loadOne({ startDiffSide: 'LEFT', startLine: 3 });
    expect(mixed.location).toEqual({ side: 'after', startLine: 5, line: 5 });
  });

  test('never get the line numbers of another version', async () => {
    const newer = 'd'.repeat(40);
    // Written on the version being reviewed, while GitHub already has a newer one.
    expect((await loadOne({}, newer)).location).toMatchObject({ line: 4 });
    const old = { oid: 'e'.repeat(40) };
    const older = commentAnswer({ originalCommit: old });
    const elsewhere = { comments: { totalCount: 1, nodes: [older] } };
    expect(await loadOne(elsewhere, newer)).not.toHaveProperty('location');
    // Seen just after new commits: GitHub has not moved the comment yet, and the two numbers do not fit together.
    const behind = commentAnswer({ commit: old });
    const mixed = { startLine: 8, comments: { totalCount: 1, nodes: [behind] } };
    expect((await loadOne(mixed)).location).toMatchObject({ startLine: 4, line: 4 });
    const both = commentAnswer({ commit: old, originalCommit: old });
    expect(
      await loadOne({ startLine: 8, comments: { totalCount: 1, nodes: [both] } }),
    ).not.toHaveProperty('location');
    expect(await loadOne({ line: null, isOutdated: true })).not.toHaveProperty('location');
    expect(await loadOne({ subjectType: 'FILE' })).not.toHaveProperty('location');
  });

  test('say what is missing, pending, or from a deleted account', async () => {
    const nodes = [commentAnswer({ author: null, state: 'PENDING', originalCommit: null })];
    const thread = await loadOne({ comments: { totalCount: 60, nodes } });
    expect(thread.missingComments).toBe(59);
    expect(thread.comments[0]).toMatchObject({ author: '', isPending: true });
  });

  test('are read page by page, up to a limit', async () => {
    const two = await load(
      threadsAnswer([threadAnswer()], HEAD, 'next'),
      threadsAnswer([threadAnswer()]),
    );
    expect(two.threads).toHaveLength(2);
    expect(two.isComplete).toBe(true);
    expect(two.requests[1]!.body).toContain('"after":"next"');

    const endless = await load(threadsAnswer([threadAnswer()], HEAD, 'next'));
    expect(endless.requests).toHaveLength(10);
    expect(endless.isComplete).toBe(false);
  });

  test('report failures that arrive as a success', async () => {
    const failed = async (body: unknown) => {
      const error: unknown = await load(json(body)).catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(GitHubError);
      return (error as GitHubError).failure;
    };
    expect(await failed({ errors: [{ type: 'RATE_LIMITED' }] })).toBe('limit');
    expect(await failed({ data: { repository: null }, errors: [{ type: 'NOT_FOUND' }] })).toBe(
      'access',
    );
    expect(await failed({ errors: [{ message: 'Something else' }] })).toBe('unexpected answer');
    expect(await failed({ data: {} })).toBe('unexpected answer');
  });
});
