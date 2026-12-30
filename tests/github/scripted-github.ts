import type { GetSession } from '../../src/github/client.ts';

export const TOKEN = 'secret-token';
export const getSession: GetSession = () => Promise.resolve({ token: TOKEN, account: 'octocat' });
export const link = { owner: 'octo', repo: 'uploads', number: 7 };
export const BASE = 'a'.repeat(40);
export const HEAD = 'b'.repeat(40);
export const MERGE_BASE = 'c'.repeat(40);

export interface Request {
  method: string;
  url: string;
  headers: Headers;
  body?: string;
}

type Answer = Response | Error;

/** Acts as GitHub. Each path has a list of answers, and the last one is repeated. */
export function scriptedGitHub(answers: Record<string, Answer | Answer[]>) {
  const requests: Request[] = [];
  const queues = new Map(Object.entries(answers).map(([path, list]) => [path, [list].flat()]));
  const sendRequest = ((input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    requests.push({
      method: init.method ?? 'GET',
      url: input,
      headers: new Headers(init.headers),
      ...(typeof init.body === 'string' && { body: init.body }),
    });
    if (init.signal?.aborted) return Promise.reject(init.signal.reason as Error);
    const queue = queues.get(url.pathname + url.search) ?? queues.get(url.pathname);
    if (!queue) return Promise.reject(new Error(`Unexpected request: ${input}`));
    const answer = queue.length > 1 ? queue.shift()! : queue[0]!;
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer.clone());
  }) as typeof fetch;
  return { sendRequest, requests };
}

export const json = (body: unknown, init?: ResponseInit) => Response.json(body, init);
export const failure = (status: number, headers: Record<string, string> = {}) =>
  json({ message: 'No' }, { status, headers });

export const PULL = '/repos/octo/uploads/pulls/7';
export const COMMITS = `${PULL}/commits`;
export const COMPARE = `/repos/octo/uploads/compare/${BASE}...${HEAD}`;

const repository = { name: 'uploads', owner: { login: 'octo' } };

/** GitHub's answer for a pull request, with only the fields that matter here. */
export function pullRequestAnswer(changes: Record<string, unknown> = {}) {
  return {
    node_id: 'PR_1',
    title: 'Limit uploads',
    body: 'The server rejects larger batches.',
    state: 'open',
    draft: false,
    merged: false,
    user: { login: 'sam' },
    base: { ref: 'main', sha: BASE, repo: repository },
    head: { ref: 'feature', sha: HEAD, repo: repository, user: { login: 'octo' } },
    commits: 1,
    changed_files: 2,
    additions: 3,
    deletions: 1,
    ...changes,
  };
}

export const GRAPHQL = '/graphql';

/** One conversation, on line 5 of the newest version unless changed. */
export function threadAnswer(changes: Record<string, unknown> = {}) {
  return {
    path: 'src/limit.ts',
    isResolved: false,
    isOutdated: false,
    subjectType: 'LINE',
    diffSide: 'RIGHT',
    startDiffSide: null,
    line: 5,
    startLine: null,
    originalLine: 4,
    originalStartLine: null,
    comments: { totalCount: 1, nodes: [commentAnswer()] },
    ...changes,
  };
}

export function commentAnswer(changes: Record<string, unknown> = {}) {
  return {
    author: { login: 'kim' },
    createdAt: '2026-12-01T10:00:00Z',
    body: 'Why 100?',
    state: 'SUBMITTED',
    commit: { oid: HEAD },
    originalCommit: { oid: HEAD },
    ...changes,
  };
}

interface OwnReviewsChanges {
  id?: string;
  login?: string;
  head?: string;
  time?: string;
  state?: string;
  isDraft?: boolean;
  viewerDidAuthor?: boolean;
}

/** Earlier reviews of the signed-in account. */
export function ownReviewsAnswer(
  nodes: unknown[] = [],
  {
    login = 'octocat',
    head = HEAD,
    time = '2026-01-03T10:00:00Z',
    ...more
  }: OwnReviewsChanges = {},
) {
  const pullRequest = {
    ...{ id: 'PR_1', headRefOid: head, state: 'OPEN', isDraft: false, viewerDidAuthor: false },
    ...{ reviews: { nodes }, ...more },
  };
  const headers = { date: new Date(time).toUTCString() };
  return json({ data: { viewer: { login }, repository: { pullRequest } } }, { headers });
}

export function reviewAnswer(changes: Record<string, unknown> = {}) {
  return {
    id: 'R_1',
    state: 'COMMENTED',
    body: 'Overall',
    url: 'https://github.com/octo/uploads/pull/7#pullrequestreview-1',
    commit: { oid: HEAD },
    comments: { totalCount: 1 },
    ...changes,
  };
}

export const postedAnswer = () =>
  json({ data: { addPullRequestReview: { pullRequestReview: { url: reviewAnswer().url } } } });

export function threadsAnswer(nodes: unknown[], head = HEAD, next: string | null = null) {
  const pageInfo = { hasNextPage: next !== null, endCursor: next };
  const pullRequest = { headRefOid: head, reviewThreads: { pageInfo, nodes } };
  return json({ data: { repository: { pullRequest } } });
}
