import type { Lookup } from '../core/agent/connector.ts';
import { z } from 'zod';
import type { FileDiff } from '../core/walkthrough/diff-types.ts';
import type { DecisionOption } from '../core/pull-request-review/decisions.ts';
import {
  commentLocationSchema,
  reviewSubmissionSchema,
  type CommentLocation,
} from '../core/pull-request-review/model.ts';
import type { ExistingThread } from '../github/threads.ts';
import type {
  ChangedFile,
  PullRequest,
  Step,
  UncoveredReason,
  Walkthrough,
} from '../core/walkthrough/model.ts';

// Described in specs/001-change-walkthrough/contracts/extension-surface.md. The panel imports only the types.

const row = z.int().nonnegative();

export const panelMessageSchema = z.discriminatedUnion('type', [
  /** The panel has loaded, for the first time or after being hidden, and needs the current state. */
  z.object({ type: z.literal('ready') }),
  z.object({
    type: z.literal('start'),
    agentId: z.string(),
    excludedPaths: z.array(z.string()),
    note: z.string(),
    /** The prompts that the developer kept, as edited. */
    prompts: z.array(z.object({ id: z.string(), text: z.string() })),
    /** Only for pull requests. */
    pullRequest: z
      .object({
        useTitle: z.boolean(),
        useDescription: z.boolean(),
        /** The developer knows that there are newer commits, and wants the version that is shown. */
        useOlderVersion: z.boolean(),
      })
      .optional(),
  }),
  z.object({ type: z.literal('cancel') }),
  z.object({ type: z.literal('visitStep'), stepId: z.string() }),
  z.object({
    type: z.literal('showMoreLines'),
    stepId: z.string(),
    path: z.string(),
    from: row,
    to: row,
  }),
  z.object({
    type: z.literal('openInEditor'),
    stepId: z.string(),
    path: z.string(),
    target: z.enum(['comparison', 'file']),
  }),
  /** Reviews the same branch, commit, or uncommitted changes again, as they are now. */
  z.object({ type: z.literal('createNew') }),
  z.object({ type: z.literal('deleteWalkthrough') }),
  z.object({
    type: z.literal('openOnGitHub'),
    /** The review that was just posted, instead of the pull request. */
    isReview: z.boolean().optional(),
  }),
  /** Shows the code of a file that no step covers completely. */
  z.object({ type: z.literal('showUncovered'), path: z.string() }),
  z.object({
    type: z.literal('saveDraft'),
    /**
     * Returned with the result, and used as the ID of a new draft. Saving again, because the result was missed
     * while the panel was hidden, then does not make a second draft.
     */
    editorId: z.uuid(),
    /** Left out for a new draft. */
    draftId: z.uuid().optional(),
    /** Left out to keep the lines of a draft whose place is not known. */
    location: commentLocationSchema.optional(),
    body: z.string(),
  }),
  z.object({ type: z.literal('deleteDraft'), draftId: z.uuid() }),
  z.object({
    type: z.literal('openSubmit'),
    /** Starts another review, instead of showing the result of the last one. */
    isNew: z.boolean(),
  }),
  z.object({
    type: z.literal('submitReview'),
    /** The view that the reviewer confirmed. Nothing is posted if it is not up to date. */
    viewId: z.uuid(),
    decision: reviewSubmissionSchema.shape.decision,
    body: z.string(),
    /** The reviewer knows that there are newer commits, and wants to post about the version they read. */
    useOlderVersion: z.boolean(),
  }),
  z.object({ type: z.literal('checkSubmission') }),
  /** Tries again after the comments could not be loaded. */
  z.object({ type: z.literal('loadComments') }),
  z.object({ type: z.literal('signIn') }),
  /** Opens GitHub's page for approving the sign-in. Only addresses on github.com are opened. */
  z.object({ type: z.literal('approveSignIn'), url: z.string() }),
]);

export type PanelMessage = z.infer<typeof panelMessageSchema>;

/** A piece of code with its color in light and dark themes. */
export interface CodePiece {
  text: string;
  light?: string;
  dark?: string;
}

export interface Problem {
  message: string;
  whatToDo: string;
  /** A button that helps, for problems with the GitHub sign-in. */
  solution?: { kind: 'sign in' } | { kind: 'approve'; url: string };
}

export interface StartView {
  title: string;
  /** What exactly is being reviewed. */
  details: string;
  /** The estimated size of what is always sent, such as commit messages. */
  baseTokens: number;
  agents: { id: string; label: string; tokenLimit: number; unavailable?: Problem }[];
  /** The agent that was used last time. It may not be available now. */
  lastAgentId?: string;
  files: FileChoice[];
  maxChangedLines: number;
  /** The developer's own prompts that were found. Missing while they are still being looked for. */
  prompts?: PromptChoice[];
  pullRequest?: PullRequestView;
}

export interface PullRequestView extends Omit<PullRequest, 'id' | 'url'> {
  /** Shortened commit ID. */
  version: string;
  /** What was read, if it is not what GitHub counts. */
  differentTotals?: PullRequest['totals'];
  /** True after the developer selected Start and there was a newer version. */
  hasNewerVersion: boolean;
}

/** Comments that are already on a pull request. */
export type CommentsView =
  | { state: 'loading' }
  | { state: 'loaded'; threads: ExistingThread[]; isComplete: boolean }
  | { state: 'failed'; problem: Problem };

/** A comment that is only on this computer. */
export interface DraftView {
  id: string;
  /** Its lines in the version being reviewed. Missing when they are not known. */
  location?: CommentLocation;
  /** The lines it was written for, which can be from an older version. */
  original: CommentLocation;
  lineText: string;
  body: string;
}

export interface DraftsView {
  drafts: DraftView[];
  /** How many files are damaged. They can belong to any pull request. */
  unreadable: number;
}

/** The page where a review is posted. Only `ready` can post something. */
export type SubmitView =
  | { state: 'loading' }
  | { state: 'failed'; problem: Problem }
  | SubmitReadyView
  | { state: 'sending' }
  /** It is not known whether the review was posted. */
  | { state: 'unclear'; problem: Problem; isChecking: boolean }
  /** With a problem if the review is on GitHub, but its drafts could not be deleted. */
  | { state: 'posted'; problem?: Problem };

export interface SubmitReadyView {
  state: 'ready';
  id: string;
  /** For example, octo/uploads#7 */
  pullRequest: string;
  title: string;
  /** Now, not when the walkthrough was created. */
  pullRequestState: PullRequest['state'];
  /** None is selected or suggested. */
  decisions: DecisionOption[];
  /** Shortened commit ID of the version that was read. */
  version: string;
  account: string;
  /** Exactly the comments that will be posted. */
  drafts: DraftView[];
  /** Drafts without lines in this version, which will not be posted. */
  leftOut: number;
  hasNewerVersion: boolean;
  /** GitHub allows only one unfinished review, and there is one from the browser. */
  hasPendingReview: boolean;
  /** Why the last attempt posted nothing. */
  problem?: Problem;
  /** The overall comment of an earlier attempt that was not posted. */
  body?: string;
}

/** Whether a pull request has commits that the walkthrough does not describe. */
export type NewCommits = 'found' | 'none' | 'unknown';

export interface PromptChoice {
  id: string;
  conversationId: string;
  conversationTitle: string;
  /** In ISO format. */
  time: string;
  text: string;
  /** Selected unless the developer decides otherwise. */
  ledToEdit: boolean;
}

export interface FileChoice {
  path: string;
  oldPath: string | null;
  kind: ChangedFile['kind'];
  changedLines: number;
  tokens: number;
  included: boolean;
  /** False for files that have no text to explain. */
  canInclude: boolean;
  /** Why the file is left out, if it is. */
  reason?: string;
}

export interface StepView {
  step: Step;
  /** Missing until the code has been prepared. */
  files?: FileView[];
}

export interface FileView extends FileDiff<CodePiece[]> {
  /** Whether the file itself can be opened, besides the comparison. */
  canOpenFile: boolean;
  /** Only for pull requests: the first and last lines of each part that accepts comments. */
  commentable?: Record<CommentLocation['side'], [from: number, to: number][]>;
}

export interface UncoveredView {
  path: string;
  reason: UncoveredReason;
  changedLines: number;
  /** Whether its code can be shown. */
  canShow: boolean;
}

export interface ProgressView {
  state: Walkthrough['state'];
  visited: string[];
  uncovered: UncoveredView[];
  isSaved: boolean;
}

export interface WalkthroughView extends ProgressView {
  title: string;
  details: string;
  agent: string;
  overview?: Walkthrough['overview'];
  files: { path: string; oldPath: string | null; kind: ChangedFile['kind'] }[];
  steps: StepView[];
  outdated: OutdatedView;
  /** The step to continue with, when a saved walkthrough is opened. */
  current?: string;
  problem?: Problem;
  /** Only while the agent works. A duration, because the panel can run on a computer with another clock. */
  elapsedMs?: number;
  lastLookup?: Lookup;
  /** Only for pull requests. */
  newCommits?: NewCommits;
}

export interface OutdatedView {
  walkthrough: boolean;
  steps: string[];
}

export type ExtensionMessage =
  | { type: 'showStart'; start: StartView }
  | { type: 'showWalkthrough'; walkthrough: WalkthroughView }
  | { type: 'stepChanged'; step: StepView }
  | ({ type: 'stateChanged' } & ProgressView)
  | { type: 'lookedUp'; lookup: Lookup }
  | { type: 'outdated'; outdated: OutdatedView }
  | { type: 'newCommits'; newCommits: NewCommits }
  | { type: 'comments'; comments: CommentsView }
  | { type: 'uncoveredFile'; file: FileView }
  | ({ type: 'drafts' } & DraftsView)
  | { type: 'showSubmit'; submit: SubmitView }
  | { type: 'draftSaved'; editorId: string; problem?: Problem }
  | { type: 'showError'; problem: Problem };
