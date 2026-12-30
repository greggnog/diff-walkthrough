import { randomUUID } from 'node:crypto';
import { WalkthroughError } from '../core/errors.ts';
import { findMissingText, listDecisions } from '../core/pull-request-review/decisions.ts';
import { MAX_COMMENT_LENGTH } from '../core/pull-request-review/model.ts';
import type { ChangeSource, PullRequest } from '../core/walkthrough/model.ts';
import type { OwnReviews } from '../github/client.ts';
import type { ReviewSubmitter, SubmitResult } from '../github/submit-review.ts';
import type { PanelMessage, Problem, SubmitReadyView, SubmitView } from './messages.ts';
import { toDraftView, toProblem, type PlacedDraft } from './views.ts';

export type Submitter = Pick<ReviewSubmitter, 'isUnclear' | 'getOwnReviews' | 'submit' | 'check'>;
type SubmitMessage = Extract<PanelMessage, { type: 'submitReview' }>;

interface Options {
  source: Extract<ChangeSource, { kind: 'pullRequest' }>;
  details: PullRequest;
  submitter: Submitter;
  listDrafts: () => Promise<{ drafts: PlacedDraft[] }>;
  show: (view: SubmitView) => void;
  /** Called after the drafts of a posted review were deleted. */
  onPosted: () => Promise<void>;
}

/** What a `ready` view was made from. */
interface Prepared {
  view: SubmitReadyView;
  own: OwnReviews;
  placed: Required<PlacedDraft>[];
}

/**
 * Lets the reviewer post a review. What they confirm is compared with the current state first, and nothing is posted
 * if anything is different.
 */
export class SubmitFlow {
  readonly #options: Options;
  #view: SubmitView = { state: 'loading' };
  /** Only the newest reading may change the view. */
  #reading = 0;
  #postedUrl: string | undefined;

  constructor(options: Options) {
    this.#options = options;
  }

  /** The address of the review that was posted last. */
  get postedUrl(): string | undefined {
    return this.#postedUrl;
  }

  /** `isNew` leaves the result of the last review. */
  async open(isNew: boolean): Promise<void> {
    const { state } = this.#view;
    if (this.#isBusy() || (state === 'posted' && !isNew)) return this.#show(this.#view);
    this.#show({ state: 'loading' });
    const reading = ++this.#reading;
    try {
      const result = await this.#read();
      if (reading === this.#reading) this.#show('own' in result ? result.view : result);
    } catch (error) {
      this.#show({ state: 'failed', problem: problemOf(error) });
      throw error;
    }
  }

  async submit(message: SubmitMessage): Promise<void> {
    const { viewId, decision, body } = message;
    const confirmed = this.#view;
    if (confirmed.state !== 'ready' || confirmed.id !== viewId) return this.#show(confirmed);
    this.#reading++;
    this.#show({ state: 'sending' });
    let result: SubmitResult;
    try {
      const current = await this.#read();
      if (!('own' in current)) {
        return this.#show(
          current.state === 'failed'
            ? { ...current, problem: nothingPosted(current.problem) }
            : current,
        );
      }
      const { view, own, placed } = current;
      const problem = findProblem(confirmed, view, message);
      if (problem) return this.#show({ ...view, problem });
      const { source, details, submitter } = this.#options;
      result = await submitter.submit(
        {
          ...{ link: source, pullRequestId: details.id, head: source.head, decision, body },
          drafts: placed,
        },
        own,
      );
      if (result.state === 'refused') {
        return this.#show({ ...view, problem: nothingPosted(toProblem(result.problem)) });
      }
    } catch (error) {
      // Expected errors, such as a full disk, happen before anything is sent. Of others, that is not certain.
      const isExpected = error instanceof WalkthroughError;
      const problem = problemOf(error);
      this.#show({ state: 'failed', problem: isExpected ? nothingPosted(problem) : problem });
      if (isExpected) return;
      throw error;
    }
    await this.#showResult(result);
  }

  /** Reads the current state again if there was a problem, for example after signing in. */
  async retry(): Promise<void> {
    if ('problem' in this.#view) await this.open(false);
  }

  /** Finds out what happened to a review whose result is unclear. */
  async check(): Promise<void> {
    const before = this.#view;
    if (before.state !== 'unclear' || before.isChecking) return this.#show(before);
    this.#show({ ...before, isChecking: true });
    try {
      const { source, details, submitter } = this.#options;
      const result = await submitter.check(source, details.id);
      if (result.state !== 'not posted') return await this.#showResult(result);
      const current = await this.#read();
      if (!('own' in current)) return this.#show(current);
      const problem = {
        message: 'Your review was not posted.',
        whatToDo: 'Your drafts were kept, and you can submit it again.',
      };
      this.#show({ ...current.view, body: result.body, problem });
    } catch (error) {
      this.#show({ state: 'unclear', problem: problemOf(error), isChecking: false });
      if (!(error instanceof WalkthroughError)) throw error;
    }
  }

  async #showResult(result: Exclude<SubmitResult, { state: 'refused' }>): Promise<void> {
    if (result.state === 'unclear') {
      const problem = toProblem(result.problem);
      return this.#show({ state: 'unclear', problem, isChecking: false });
    }
    const { url, cleanUpProblem } = result;
    this.#postedUrl = url;
    this.#show({ state: 'posted', ...(cleanUpProblem && { problem: toProblem(cleanUpProblem) }) });
    await this.#options.onPosted();
  }

  async #read(): Promise<Prepared | Exclude<SubmitView, SubmitReadyView>> {
    const { source, details, submitter, listDrafts } = this.#options;
    try {
      if (await submitter.isUnclear(source)) {
        const problem = {
          message: 'It is not known whether your last review of this pull request was posted.',
          whatToDo: 'Check before you submit another one.',
        };
        return { state: 'unclear', problem, isChecking: false };
      }
      const [own, { drafts }] = await Promise.all([
        submitter.getOwnReviews(source, details.id),
        listDrafts(),
      ]);
      const placed = drafts.flatMap(({ draft, location }) =>
        location ? [{ draft, location }] : [],
      );
      const view: SubmitReadyView = {
        state: 'ready',
        id: randomUUID(),
        pullRequest: `${source.owner}/${source.repo}#${source.number}`,
        title: details.title,
        pullRequestState: own.state,
        decisions: listDecisions(own.isOwn),
        version: source.head.slice(0, 7),
        account: own.account,
        drafts: placed.map(toDraftView),
        leftOut: drafts.length - placed.length,
        hasNewerVersion: own.newestHead !== source.head,
        hasPendingReview: own.reviews.some(({ state }) => state === 'PENDING'),
      };
      return { view, own, placed };
    } catch (error) {
      if (!(error instanceof WalkthroughError)) throw error;
      return { state: 'failed', problem: toProblem(error) };
    }
  }

  #isBusy(): boolean {
    const view = this.#view;
    return view.state === 'sending' || (view.state === 'unclear' && view.isChecking);
  }

  #show(view: SubmitView): void {
    this.#view = view;
    this.#options.show(view);
  }
}

/** Why nothing is posted, or undefined if it can be. */
function findProblem(
  confirmed: SubmitReadyView,
  current: SubmitReadyView,
  { decision, body, useOlderVersion }: SubmitMessage,
): Problem | undefined {
  const content = ({ account, drafts, pullRequestState }: SubmitReadyView) =>
    JSON.stringify([account, drafts, pullRequestState]);
  if (content(confirmed) !== content(current)) {
    return {
      message:
        'Nothing was posted, because your drafts, your account, or the state of the pull request changed.',
      whatToDo: 'Read the review below again, then submit it.',
    };
  }
  if (current.hasPendingReview) {
    return {
      message: 'Nothing was posted, because you have an unfinished review on GitHub.',
      whatToDo: 'Submit or discard it on GitHub first.',
    };
  }
  if (current.hasNewerVersion && !(confirmed.hasNewerVersion && useOlderVersion)) {
    return {
      message: 'Nothing was posted yet, because the pull request has newer commits.',
      whatToDo: 'Confirm below that you still want to review the version you read.',
    };
  }
  if (body.length > MAX_COMMENT_LENGTH) {
    return {
      message: 'The overall comment is too long for GitHub.',
      whatToDo: `Shorten it to ${MAX_COMMENT_LENGTH.toLocaleString('en')} characters.`,
    };
  }
  const blocked = current.decisions.find((option) => option.decision === decision)?.blocked;
  if (blocked !== undefined) return { message: blocked, whatToDo: 'Choose another decision.' };
  const whatToDo = findMissingText(decision, body, current.drafts.length);
  return whatToDo === undefined ? undefined : { message: 'Nothing was posted yet.', whatToDo };
}

const nothingPosted = (problem: Problem): Problem => ({
  ...problem,
  whatToDo: `Nothing was posted, and your drafts were kept. ${problem.whatToDo}`,
});

const problemOf = (error: unknown): Problem =>
  error instanceof WalkthroughError
    ? toProblem(error)
    : {
        message: 'Something unexpected went wrong.',
        whatToDo: 'Look at the pull request on GitHub before you try again.',
      };
