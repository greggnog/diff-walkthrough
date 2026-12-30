import { WalkthroughError } from '../core/errors.ts';
import type {
  CommentLocation,
  DraftComment,
  ReviewSubmission,
} from '../core/pull-request-review/model.ts';
import type { DraftStore } from '../core/store/draft-store.ts';
import type { SubmissionStore } from '../core/store/submission-store.ts';
import { isSameAccount, type GitHubClient, type OwnReview, type OwnReviews } from './client.ts';
import { GitHubError } from './errors.ts';
import type { PullRequestLink } from './pull-request-link.ts';

/**
 * Until this long after sending, a review that is not there can still appear: our own request ends after 30 seconds,
 * another window may still be sending, and GitHub may still be working on it.
 */
export const SETTLE_TIME = 60_000;

const STATES = {
  comment: 'COMMENTED',
  approve: 'APPROVED',
  'request changes': 'CHANGES_REQUESTED',
} satisfies Record<ReviewSubmission['decision'], string>;

export interface NewReview {
  link: PullRequestLink;
  /** GitHub's ID of the pull request. */
  pullRequestId: string;
  /** The version that was read. */
  head: string;
  decision: ReviewSubmission['decision'];
  body: string;
  /** Each with its lines in that version. */
  drafts: { draft: DraftComment; location: CommentLocation }[];
}

export type SubmitResult =
  | {
      state: 'posted';
      url: string;
      /** The review is on GitHub, but some of its drafts are still on this computer. */
      cleanUpProblem?: WalkthroughError;
    }
  /** Nothing was posted. */
  | { state: 'refused'; problem: WalkthroughError }
  | { state: 'unclear'; problem: WalkthroughError };

export type CheckResult =
  | Extract<SubmitResult, { state: 'posted' | 'unclear' }>
  /** With the overall comment, which may be nowhere else after a restart. */
  | { state: 'not posted'; body: string };

interface Options {
  client: Pick<GitHubClient, 'getOwnReviews' | 'submitReview'>;
  submissions: SubmissionStore;
  drafts: Pick<DraftStore, 'list' | 'delete'>;
}

/** Posts a review at most once. Explained in research.md (R6). */
export class ReviewSubmitter {
  readonly #options: Options;

  constructor(options: Options) {
    this.#options = options;
  }

  /** Whether an earlier review of this pull request has no known result. */
  async isUnclear(link: PullRequestLink): Promise<boolean> {
    return (await this.#options.submissions.get(link)) !== undefined;
  }

  getOwnReviews(link: PullRequestLink, pullRequestId: string): Promise<OwnReviews> {
    return this.#options.client.getOwnReviews(link, pullRequestId);
  }

  /** `own` must have been read just before. */
  async submit(review: NewReview, own: OwnReviews): Promise<SubmitResult> {
    const { client, submissions } = this.#options;
    const { link, pullRequestId, head, decision, body, drafts } = review;
    const submission: ReviewSubmission = {
      ...{ owner: link.owner, repo: link.repo, number: link.number },
      ...{ head, account: own.account, decision, body },
      drafts: drafts.map(({ draft: { id, updatedAt } }) => ({ id, updatedAt })),
      earlierReviews: own.reviews.map(({ id }) => id),
      startedAt: own.time.toISOString(),
    };
    if (!(await submissions.add(submission))) {
      const problem = new WalkthroughError(
        'A review of this pull request was already sent, for example from another window.',
        'Check its result first.',
      );
      return { state: 'unclear', problem };
    }
    const comments = drafts.map(({ draft, location }) => ({ location, body: draft.body }));
    let url: string;
    try {
      url = await client.submitReview({
        ...{ account: own.account, pullRequestId, head, decision, body, comments },
      });
    } catch (error) {
      // Only GitHub's own answers show that nothing was posted. Any other error keeps the record.
      if (!(error instanceof GitHubError)) throw error;
      if (error.failure === 'unclear') return { state: 'unclear', problem: error };
      await submissions.delete(link);
      return { state: 'refused', problem: error };
    }
    return this.#finish(submission, url);
  }

  /** Looks for a review whose result was unclear. Fails if GitHub cannot be asked, and then nothing changes. */
  async check(link: PullRequestLink, pullRequestId: string): Promise<CheckResult> {
    const { client, submissions } = this.#options;
    const submission = await submissions.get(link);
    if (submission === undefined || submission === 'damaged') {
      await submissions.delete(link);
      return { state: 'not posted', body: '' };
    }
    const own = await client.getOwnReviews(link, pullRequestId);
    if (!isSameAccount(own.account, submission.account)) {
      throw new WalkthroughError(
        `The review was sent as ${submission.account}, but you are signed in as ${own.account}.`,
        `Sign in to GitHub as ${submission.account}, then check again.`,
      );
    }
    const found = own.reviews.find((review) => isResultOf(review, submission));
    if (found) return this.#finish(submission, found.url);
    if (own.time.getTime() - Date.parse(submission.startedAt) < SETTLE_TIME) {
      const problem = new WalkthroughError(
        'The review is not on GitHub yet, but it could still arrive.',
        'Check again in a minute.',
      );
      return { state: 'unclear', problem };
    }
    await submissions.delete(link);
    return { state: 'not posted', body: submission.body };
  }

  /** The record is deleted last. If this is interrupted, checking finds the review and continues here. */
  async #finish(
    submission: ReviewSubmission,
    url: string,
  ): Promise<SubmitResult & { state: 'posted' }> {
    const { submissions, drafts } = this.#options;
    try {
      const current = (await drafts.list(submission)).drafts;
      for (const { id, updatedAt } of submission.drafts) {
        // One that was edited since then has text that is not on GitHub.
        if (current.some((draft) => draft.id === id && draft.updatedAt === updatedAt)) {
          await drafts.delete(id);
        }
      }
      await submissions.delete(submission);
    } catch (error) {
      if (!(error instanceof WalkthroughError)) throw error;
      return { state: 'posted', url, cleanUpProblem: error };
    }
    return { state: 'posted', url };
  }
}

function isResultOf(review: OwnReview, submission: ReviewSubmission): boolean {
  return (
    !submission.earlierReviews.includes(review.id) &&
    review.head === submission.head &&
    hasDecision(review, submission.decision) &&
    review.commentCount === submission.drafts.length &&
    plain(review.body) === plain(submission.body)
  );
}

/** GitHub can dismiss an approval or a request for changes later, for example when there are new commits. */
const hasDecision = ({ state }: OwnReview, decision: ReviewSubmission['decision']): boolean =>
  state === STATES[decision] || (state === 'DISMISSED' && decision !== 'comment');

/** GitHub keeps the text as it is. This only guards against a change of that. */
const plain = (text: string): string => text.replaceAll('\r\n', '\n').normalize().trim();
