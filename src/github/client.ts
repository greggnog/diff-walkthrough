import { z } from 'zod';
import { commitIdSchema, type ChangeSet, type PullRequest } from '../core/walkthrough/model.ts';
import { GitHubError, noAccess } from './errors.ts';
import { isRepository, pullRequestUrl, type PullRequestLink } from './pull-request-link.ts';
import type { CommentLocation, ReviewSubmission } from '../core/pull-request-review/model.ts';
import type { ExistingThread, ExistingThreads } from './threads.ts';

export interface GitHubSession {
  token: string;
  account: string;
}

/** Asked before every request, so that the token is not kept here. Undefined means not signed in. */
export type GetSession = () => Promise<GitHubSession | undefined>;

export interface PullRequestDetails {
  /** With the repository's current name, which can differ from the one in an old link. */
  link: PullRequestLink;
  base: string;
  head: string;
  commitCount: number;
  pullRequest: Omit<PullRequest, 'missingCommitMessages'>;
}

export interface OwnReview {
  id: string;
  state: string;
  body: string;
  url: string;
  /** The version it is about. */
  head: string | undefined;
  commentCount: number;
}

/** What has to be known before a review is submitted, and to find it afterwards. */
export interface OwnReviews {
  account: string;
  /** The newest version of the pull request. */
  newestHead: string;
  /** Now, which can differ from when the walkthrough was created. */
  state: PullRequest['state'];
  /** Whether the account opened the pull request. */
  isOwn: boolean;
  /** The last 100, including one that was started in the browser and not submitted. */
  reviews: OwnReview[];
  /** GitHub's time of this answer. */
  time: Date;
}

export interface ReviewToPost extends Pick<
  ReviewSubmission,
  'account' | 'head' | 'decision' | 'body'
> {
  /** GitHub's ID of the pull request. */
  pullRequestId: string;
  comments: { location: CommentLocation; body: string }[];
}

const API = 'https://api.github.com';
const API_VERSION = '2022-11-28';
const TIMEOUT = 30_000;
const MAX_REDIRECTS = 3;
const COMMITS_PER_PAGE = 100;
/** GitHub lists at most 250 commits of a pull request. */
const MAX_COMMIT_PAGES = 3;

const count = z.int().nonnegative();
const accountSchema = z.object({ login: z.string() });
const repositorySchema = z
  .object({ name: z.string(), owner: accountSchema })
  .refine(({ name, owner }) => isRepository(owner.login, name), 'Unexpected repository name');

const pullRequestAnswer = z.object({
  node_id: z.string().min(1),
  title: z.string(),
  body: z.string().nullable(),
  state: z.enum(['open', 'closed']),
  draft: z.boolean().optional(),
  merged: z.boolean(),
  user: accountSchema.nullable(),
  base: z.object({ ref: z.string(), sha: commitIdSchema, repo: repositorySchema }),
  head: z.object({
    ref: z.string(),
    sha: commitIdSchema,
    /** Null if the fork was deleted. */
    repo: repositorySchema.nullable(),
    user: accountSchema.nullish(),
  }),
  commits: count,
  changed_files: count,
  additions: count,
  deletions: count,
});
const compareAnswer = z.object({ merge_base_commit: z.object({ sha: commitIdSchema }) });
const commitsAnswer = z.array(
  z.object({ sha: commitIdSchema, commit: z.object({ message: z.string() }) }),
);

const lineNumber = z.int().positive().nullable();
const sideSchema = z.enum(['LEFT', 'RIGHT']);
const threadSchema = z.object({
  path: z.string(),
  isResolved: z.boolean(),
  isOutdated: z.boolean(),
  subjectType: z.string(),
  diffSide: sideSchema,
  startDiffSide: sideSchema.nullable(),
  line: lineNumber,
  startLine: lineNumber,
  originalLine: lineNumber,
  originalStartLine: lineNumber,
  comments: z.object({
    totalCount: count,
    nodes: z.array(
      z.object({
        author: accountSchema.nullable(),
        createdAt: z.string(),
        body: z.string(),
        state: z.string(),
        /** The version that the thread's line numbers refer to. */
        commit: z.object({ oid: z.string() }).nullable(),
        originalCommit: z.object({ oid: z.string() }).nullable(),
      }),
    ),
  }),
});
const threadsAnswer = z.object({
  repository: z.object({
    pullRequest: z.object({
      headRefOid: z.string(),
      reviewThreads: z.object({
        pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
        nodes: z.array(threadSchema),
      }),
    }),
  }),
});

const MAX_THREAD_PAGES = 10;
const THREADS_QUERY = `query ($owner: String!, $repo: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $number) {
      headRefOid
      reviewThreads(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          path isResolved isOutdated subjectType diffSide startDiffSide
          line startLine originalLine originalStartLine
          comments(first: 50) {
            totalCount
            nodes { author { login } createdAt body state commit { oid } originalCommit { oid } }
          }
        }
      }
    }
  }
}`;

const ownReviewsAnswer = z.object({
  viewer: accountSchema,
  repository: z.object({
    pullRequest: z.object({
      id: z.string(),
      headRefOid: commitIdSchema,
      state: z.enum(['OPEN', 'CLOSED', 'MERGED']),
      isDraft: z.boolean(),
      viewerDidAuthor: z.boolean(),
      reviews: z.object({
        nodes: z.array(
          z.object({
            id: z.string(),
            state: z.string(),
            body: z.string(),
            url: z.string(),
            commit: z.object({ oid: z.string() }).nullable(),
            comments: z.object({ totalCount: count }),
          }),
        ),
      }),
    }),
  }),
});
const OWN_REVIEWS_QUERY = `query ($owner: String!, $repo: String!, $number: Int!, $account: String!) {
  viewer { login }
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $number) {
      id headRefOid state isDraft viewerDidAuthor
      reviews(last: 100, author: $account) {
        nodes { id state body url commit { oid } comments { totalCount } }
      }
    }
  }
}`;

const submitAnswer = z.object({
  data: z.object({
    addPullRequestReview: z.object({ pullRequestReview: z.object({ url: z.string() }) }),
  }),
});
/** The only request of this extension that changes anything on GitHub. */
const SUBMIT_REVIEW = `mutation ($input: AddPullRequestReviewInput!) {
  addPullRequestReview(input: $input) { pullRequestReview { url } }
}`;
const EVENTS = {
  comment: 'COMMENT',
  approve: 'APPROVE',
  'request changes': 'REQUEST_CHANGES',
} satisfies Record<ReviewSubmission['decision'], string>;
/** With these, GitHub did nothing. Others, such as an internal time limit, say nothing about the result. */
const REFUSALS = ['UNPROCESSABLE', 'NOT_FOUND', 'FORBIDDEN', 'RATE_LIMITED', 'INSUFFICIENT_SCOPES'];
const MAX_REASON_LENGTH = 500;

const graphQLErrors = z.object({
  errors: z.array(z.object({ type: z.string().optional(), message: z.string().optional() })).min(1),
});

/** The only code that talks to GitHub's API. What it may ask is listed in contracts/github.md. */
export class GitHubClient {
  readonly #getSession: GetSession;
  readonly #fetch: typeof fetch;

  constructor(getSession: GetSession, sendRequest: typeof fetch = fetch) {
    this.#getSession = getSession;
    this.#fetch = sendRequest;
  }

  /** Call 1 */
  async getPullRequest(link: PullRequestLink, signal?: AbortSignal): Promise<PullRequestDetails> {
    const answer = await this.#get(`${path(link)}/pulls/${link.number}`, pullRequestAnswer, signal);
    const { base, head } = answer;
    const current = { owner: base.repo.owner.login, repo: base.repo.name, number: link.number };
    return {
      link: current,
      base: base.sha,
      head: head.sha,
      commitCount: answer.commits,
      pullRequest: {
        id: answer.node_id,
        url: pullRequestUrl(current),
        title: answer.title,
        description: answer.body ?? '',
        author: answer.user?.login ?? '',
        state: stateOf(answer),
        baseBranch: base.ref,
        headBranch: headBranch(answer),
        totals: {
          files: answer.changed_files,
          addedLines: answer.additions,
          removedLines: answer.deletions,
        },
      },
    };
  }

  /** Call 2. GitHub compares a pull request with the commit where it split from its base. */
  async getMergeBase({ link, base, head }: PullRequestDetails, signal?: AbortSignal) {
    // Only the first page lists files, and they are not needed.
    const url = `${path(link)}/compare/${base}...${head}?per_page=1&page=2`;
    return (await this.#get(url, compareAnswer, signal)).merge_base_commit.sha;
  }

  /** Call 3. Oldest first. */
  async getCommits(
    { link, commitCount }: PullRequestDetails,
    signal?: AbortSignal,
  ): Promise<{ commits: ChangeSet['commits']; missing: number }> {
    const commits: ChangeSet['commits'] = [];
    for (let page = 1; page <= MAX_COMMIT_PAGES; page++) {
      const url = `${path(link)}/pulls/${link.number}/commits?per_page=${COMMITS_PER_PAGE}&page=${page}`;
      const answer = await this.#get(url, commitsAnswer, signal);
      commits.push(...answer.map(({ sha, commit }) => ({ sha, message: commit.message.trim() })));
      if (answer.length < COMMITS_PER_PAGE) break;
    }
    return { commits, missing: Math.max(0, commitCount - commits.length) };
  }

  /** Call 5. `head` is the version being reviewed. */
  async getThreads(
    { owner, repo, number }: PullRequestLink,
    head: string,
    signal?: AbortSignal,
  ): Promise<ExistingThreads> {
    const threads: ExistingThread[] = [];
    let after: string | null = null;
    for (let page = 0; page < MAX_THREAD_PAGES; page++) {
      const variables = { owner, repo, number, after };
      const answer: Answer<z.infer<typeof threadsAnswer>> = await this.#query(
        THREADS_QUERY,
        variables,
        threadsAnswer,
        signal,
      );
      const { headRefOid, reviewThreads } = answer.data.repository.pullRequest;
      threads.push(
        ...reviewThreads.nodes.map((thread) => toThread(thread, head, headRefOid === head)),
      );
      if (!reviewThreads.pageInfo.hasNextPage) return { threads, isComplete: true };
      after = reviewThreads.pageInfo.endCursor;
    }
    return { threads, isComplete: false };
  }

  /**
   * Call 6. The address can lead to another pull request by now, after a repository was renamed and its old name was
   * used again. So it has to be the one with this ID.
   */
  async getOwnReviews(
    { owner, repo, number }: PullRequestLink,
    pullRequestId: string,
    signal?: AbortSignal,
  ): Promise<OwnReviews> {
    const account = (await this.#getSession())?.account ?? '';
    const variables = { owner, repo, number, account };
    const { data, time } = await this.#query(
      OWN_REVIEWS_QUERY,
      variables,
      ownReviewsAnswer,
      signal,
    );
    // Otherwise, the list could be empty although there are reviews.
    if (!isSameAccount(data.viewer.login, account) || !time) throw unexpectedAnswer();
    const { id, headRefOid, state, isDraft, viewerDidAuthor, reviews } =
      data.repository.pullRequest;
    if (id !== pullRequestId) {
      throw new GitHubError(
        'access',
        `${owner}/${repo}#${number} is not the pull request that you read. The repository was probably renamed or replaced.`,
        'Copy the current link of the pull request, and start a new walkthrough.',
      );
    }
    return {
      account: data.viewer.login,
      newestHead: headRefOid,
      state: stateOf({
        merged: state === 'MERGED',
        state: state === 'OPEN' ? 'open' : 'closed',
        draft: isDraft,
      }),
      isOwn: viewerDidAuthor,
      reviews: reviews.nodes.map(({ commit, comments, ...review }) => ({
        ...review,
        head: commit?.oid,
        commentCount: comments.totalCount,
      })),
      time,
    };
  }

  /**
   * Call 7. Sent once and never repeated. Returns the address of the review. The failure is `unclear` if GitHub may
   * have posted it, and anything else means that nothing was posted.
   */
  async submitReview(review: ReviewToPost): Promise<string> {
    const session = await this.#getSession();
    if (!session || !isSameAccount(session.account, review.account)) {
      throw refused(
        `You are no longer signed in as ${review.account}.`,
        'Read the review again, then submit it.',
      );
    }
    const input = {
      pullRequestId: review.pullRequestId,
      commitOID: review.head,
      event: EVENTS[review.decision],
      body: review.body,
      threads: review.comments.map(toNewThread),
    };
    const body = JSON.stringify({ query: SUBMIT_REVIEW, variables: { input } });
    const limit = AbortSignal.timeout(TIMEOUT);
    let answer: unknown;
    let headers: Headers;
    try {
      const response = await this.#send(`${API}/graphql`, session, limit, body);
      if (response.status >= 400 && response.status < 500 && response.status !== 408) {
        throw describeFailure(response, session);
      }
      ({ headers } = response);
      answer = JSON.parse(await untilAborted(response.text(), limit));
    } catch (error) {
      throw error instanceof GitHubError ? error : unclear(error);
    }
    const posted = submitAnswer.safeParse(answer);
    if (posted.success) return posted.data.data.addPullRequestReview.pullRequestReview.url;
    const errors = graphQLErrors.safeParse(answer).data?.errors ?? [];
    if (errors.length > 0 && errors.every(({ type }) => REFUSALS.includes(type ?? ''))) {
      const approval = needsApproval(headers);
      if (approval) throw approval;
      const reasons = errors.flatMap(({ message }) => (message ? [message] : [])).join(' ');
      throw refused(
        reasons === ''
          ? 'GitHub did not accept the review, and gave no reason.'
          : `GitHub did not accept the review: ${reasons.slice(0, MAX_REASON_LENGTH)}`,
        'If you can, correct that and submit it again. Otherwise, use GitHub.',
      );
    }
    throw unclear(posted.error);
  }

  /** Only for reading. It is repeated after a connection failure, so it must never change anything. */
  async #query<T>(
    query: string,
    variables: Record<string, unknown>,
    schema: z.ZodType<T>,
    signal?: AbortSignal,
  ): Promise<Answer<T>> {
    const session = await this.#getSession();
    const body = JSON.stringify({ query, variables });
    const response = await this.#read(`${API}/graphql`, session, signal, body);
    if (!response.ok) throw describeFailure(response, session);
    const answer = await readJson(response, signal);
    const failure = graphQLErrors.safeParse(answer).data?.errors[0];
    if (failure?.type === 'RATE_LIMITED') throw limited(response.headers);
    if (failure?.type === 'NOT_FOUND' || failure?.type === 'FORBIDDEN') {
      throw needsApproval(response.headers) ?? noAccess(session?.account);
    }
    const parsed = z.object({ data: schema }).safeParse(answer);
    if (parsed.success && !failure) {
      const time = new Date(response.headers.get('date') ?? '');
      return { data: parsed.data.data, time: Number.isNaN(time.getTime()) ? undefined : time };
    }
    throw unexpectedAnswer(parsed.error);
  }

  async #get<T>(urlPath: string, schema: z.ZodType<T>, signal?: AbortSignal): Promise<T> {
    const session = await this.#getSession();
    let url = `${API}${urlPath}`;
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
      const response = await this.#read(url, session, signal);
      const next = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && next !== null) {
        // A renamed repository. The token must not go anywhere else.
        const target = URL.parse(next, url);
        if (target?.origin !== API) break;
        url = target.href;
        continue;
      }
      if (!response.ok) throw describeFailure(response, session);
      const parsed = schema.safeParse(await readJson(response, signal));
      if (parsed.success) return parsed.data;
      throw unexpectedAnswer(parsed.error);
    }
    throw unexpectedAnswer();
  }

  /** Reading can be repeated safely. Submitting must never go through here. */
  async #read(
    url: string,
    session: GitHubSession | undefined,
    signal?: AbortSignal,
    query?: string,
  ) {
    const send = () => {
      const limit = AbortSignal.any([AbortSignal.timeout(TIMEOUT), ...(signal ? [signal] : [])]);
      return this.#send(url, session, limit, query);
    };
    try {
      return await send();
    } catch (error) {
      signal?.throwIfAborted();
      // Waiting as long again would rarely help.
      if (error instanceof DOMException && error.name === 'TimeoutError') throw noConnection(error);
    }
    try {
      return await send();
    } catch (error) {
      signal?.throwIfAborted();
      throw noConnection(error);
    }
  }

  #send(
    url: string,
    session: GitHubSession | undefined,
    signal: AbortSignal,
    body?: string,
  ): Promise<Response> {
    const response = this.#fetch(url, {
      redirect: 'manual',
      ...(body !== undefined && { method: 'POST', body }),
      signal,
      headers: {
        accept: 'application/vnd.github+json',
        'user-agent': 'diff-walkthrough',
        'x-github-api-version': API_VERSION,
        ...(session && { authorization: `Bearer ${session.token}` }),
      },
    });
    return untilAborted(response, signal);
  }
}

interface Answer<T> {
  data: T;
  /** GitHub's time, if it said so. */
  time: Date | undefined;
}

/** GitHub ignores case in names. */
export const isSameAccount = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

function toNewThread({ location, body }: ReviewToPost['comments'][number]) {
  const { path, startLine, line } = location;
  const side = location.side === 'before' ? 'LEFT' : 'RIGHT';
  return { path, body, side, line, ...(startLine < line && { startLine, startSide: side }) };
}

/**
 * VS Code's own `fetch` first looks up certificates and a proxy, and ignores the signal until that is done. Without
 * this, neither the time limit nor Cancel would work if the lookup never ends.
 */
async function untilAborted<T>(result: Promise<T>, signal: AbortSignal): Promise<T> {
  let onAbort = () => {};
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => {
      reject(signal.reason as Error);
    };
  });
  signal.addEventListener('abort', onAbort, { once: true });
  if (signal.aborted) onAbort();
  try {
    return await Promise.race([result, aborted]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

type ThreadAnswer = z.infer<typeof threadSchema>;

/**
 * GitHub gives line numbers for the newest version, and for the version that was commented on. Neither may be the
 * one being reviewed, and then the lines are unknown. Just after new commits, GitHub mixes numbers of two versions
 * until it has moved the comment to the newest one.
 */
function linesOf(
  thread: ThreadAnswer,
  head: string,
  isNewest: boolean,
): { line: number | null; startLine: number | null } {
  const first = thread.comments.nodes[0];
  const isMoved = isNewest && first?.commit?.oid === head;
  const isOriginal = first?.originalCommit?.oid === head;
  const { diffSide, startDiffSide } = thread;
  // A range that covers both sides is shown at its last line.
  const isRange = startDiffSide === null || startDiffSide === diffSide;
  if (isMoved) return { line: thread.line, startLine: isRange ? thread.startLine : null };
  if (!isOriginal) return { line: null, startLine: null };
  return { line: thread.originalLine, startLine: isRange ? thread.originalStartLine : null };
}

function toThread(thread: ThreadAnswer, head: string, isNewest: boolean): ExistingThread {
  const { path, isResolved, isOutdated, subjectType, diffSide, comments } = thread;
  const { line, startLine } = linesOf(thread, head, isNewest);
  return {
    path,
    isResolved,
    isOutdated,
    ...(line !== null &&
      subjectType === 'LINE' && {
        location: {
          side: diffSide === 'LEFT' ? ('before' as const) : ('after' as const),
          startLine: startLine ?? line,
          line,
        },
      }),
    comments: comments.nodes.map(({ author, createdAt, body, state }) => ({
      author: author?.login ?? '',
      time: createdAt,
      text: body,
      isPending: state === 'PENDING',
    })),
    missingComments: Math.max(0, comments.totalCount - comments.nodes.length),
  };
}

function path({ owner, repo }: PullRequestLink): string {
  return `/repos/${owner}/${repo}`;
}

function stateOf({
  merged,
  state,
  draft,
}: Pick<z.infer<typeof pullRequestAnswer>, 'merged' | 'state' | 'draft'>): PullRequest['state'] {
  if (merged) return 'merged';
  if (state === 'closed') return 'closed';
  return draft ? 'draft' : 'open';
}

function headBranch({ base, head }: z.infer<typeof pullRequestAnswer>): string {
  const isSame =
    head.repo?.name === base.repo.name && head.repo.owner.login === base.repo.owner.login;
  if (isSame) return head.ref;
  return `${head.repo?.owner.login ?? head.user?.login ?? 'deleted fork'}:${head.ref}`;
}

async function readJson(response: Response, signal?: AbortSignal): Promise<unknown> {
  let body: string;
  try {
    body = await response.text();
  } catch (error) {
    signal?.throwIfAborted();
    throw noConnection(error);
  }
  try {
    return JSON.parse(body);
  } catch (error) {
    throw unexpectedAnswer(error);
  }
}

function describeFailure(
  { status, headers }: Response,
  session: GitHubSession | undefined,
): GitHubError {
  if (status === 401) {
    return new GitHubError(
      'sign-in',
      'GitHub no longer accepts this sign-in.',
      'Sign in to GitHub again.',
    );
  }
  const approval = status === 403 ? needsApproval(headers) : undefined;
  if (approval) return approval;
  const isLimited = headers.has('retry-after') || headers.get('x-ratelimit-remaining') === '0';
  if (status === 429 || (status === 403 && isLimited)) {
    return limited(headers);
  }
  if (status === 403 || status === 404) return noAccess(session?.account);
  return new GitHubError(
    'unexpected answer',
    `GitHub could not answer (status ${status}).`,
    'Try again in a few minutes.',
  );
}

/** An organization can require its own sign-in. GitHub then says where to approve it. */
function needsApproval(headers: Headers): GitHubError | undefined {
  const link = /\burl=(\S+)/.exec(headers.get('x-github-sso') ?? '')?.[1];
  if (link === undefined) return undefined;
  return new GitHubError(
    'single sign-on',
    'The organization that owns this pull request needs you to approve this sign-in.',
    "Approve it on GitHub's page, then try again.",
    { link: URL.parse(link)?.origin === 'https://github.com' ? link : undefined },
  );
}

function limited(headers: Headers): GitHubError {
  return new GitHubError(
    'limit',
    'GitHub is limiting requests from your account or network for now.',
    `Try again ${waitingTime(headers)}.`,
  );
}

function waitingTime(headers: Headers): string {
  const resetAt = Number(headers.get('x-ratelimit-reset')) - Date.now() / 1000;
  const seconds = Number(headers.get('retry-after')) || resetAt;
  if (!(seconds > 0)) return 'in a few minutes';
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1 ? 'in a minute' : `in about ${minutes} minutes`;
}

function noConnection(cause: unknown): GitHubError {
  return new GitHubError(
    'connection',
    'GitHub could not be reached.',
    'Check your internet connection, then try again.',
    { cause },
  );
}

function refused(message: string, whatToDo: string): GitHubError {
  return new GitHubError('refused', message, whatToDo);
}

function unclear(cause: unknown): GitHubError {
  return new GitHubError(
    'unclear',
    "GitHub's answer did not arrive, so it is not known whether your review was posted.",
    'Check before you submit it again.',
    { cause },
  );
}

function unexpectedAnswer(cause?: unknown): GitHubError {
  return new GitHubError(
    'unexpected answer',
    "GitHub's answer was not in the expected form.",
    'Try again. If it keeps happening, look for an update of this extension.',
    { cause },
  );
}
