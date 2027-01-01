import type {
  AgentConnector,
  AgentOption,
  AgentUsage,
  FoundPrompt,
  Lookup,
} from '../core/agent/connector.ts';
import {
  createWalkthrough,
  type CreateResult,
  estimateTokens,
  materialTokenLimit,
} from '../core/agent/create-walkthrough.ts';
import { describeChanges } from '../core/agent/instructions.ts';
import { WalkthroughError } from '../core/errors.ts';
import {
  countIncludedLines,
  includedFiles,
  withExcludedFiles,
  type Review,
} from '../core/git/change-set.ts';
import { createFileAccess } from '../core/git/file-access.ts';
import { splitLines } from '../core/git/parse-diff.ts';
import { readLastCommitTime } from '../core/git/refs.ts';
import type { RunGit } from '../core/git/run-git.ts';
import { commentableSections, findLineText } from '../core/pull-request-review/locations.ts';
import {
  MAX_COMMENT_LENGTH,
  type DraftComment,
  type PullRequestId,
} from '../core/pull-request-review/model.ts';
import { placeDraft } from '../core/pull-request-review/move-drafts.ts';
import type { DraftStore } from '../core/store/draft-store.ts';
import type { SavedWalkthrough } from '../core/store/walkthrough-store.ts';
import {
  buildFileRows,
  selectStepRows,
  type FileRows,
  type RowRange,
} from '../core/walkthrough/diff-rows.ts';
import {
  filePath,
  type Background,
  type ChangedFile,
  type ChangeSet,
  type CodeReference,
  type Step,
  type Walkthrough,
} from '../core/walkthrough/model.ts';
import { findOutdated } from '../core/walkthrough/outdated.ts';
import { countTotals, hasSameTotals } from '../github/read-pull-request.ts';
import type { ExistingThreads } from '../github/threads.ts';
import { describeSource } from './describe-source.ts';
import { UNCOVERED } from './pages.ts';
import { SubmitFlow, type Submitter } from './submit-flow.ts';
import { summarizeUncovered } from './uncovered.ts';
import { toDraftView, toProblem, type PlacedDraft } from './views.ts';
import type {
  CodePiece,
  CommentsView,
  ExtensionMessage,
  FileChoice,
  FileView,
  NewCommits,
  OutdatedView,
  PanelMessage,
  Problem,
  ProgressView,
  PullRequestView,
  StepView,
  WalkthroughView,
} from './messages.ts';

export interface OpenRequest {
  target: 'comparison' | 'file';
  path: string;
  /** Null when the file did not exist in that version. */
  before: string | null;
  after: string | null;
  /** The first line to show, in the version after the change. */
  line: number;
}

/** What a review of a pull request needs from its host. */
export interface PullRequestAccess {
  hasNewCommits: (signal: AbortSignal) => Promise<boolean>;
  loadThreads: (signal: AbortSignal) => Promise<ExistingThreads>;
  /** Opens the pull request, or the given page of it. */
  openOnGitHub: (page?: string) => Promise<void>;
  submitter: Submitter;
  /** Asks the reviewer to sign in. Fails if they do not. */
  signIn: () => Promise<void>;
  drafts: Pick<DraftStore, 'add' | 'update' | 'delete' | 'list'>;
  /** Called after a draft was saved or deleted, so that other tabs can show it. */
  onDraftsChanged?: () => void;
}

export interface ReviewControllerOptions {
  git: RunGit;
  review: Review;
  connectors: AgentConnector[];
  maxChangedLines: number;
  /** Only for pull requests. */
  pullRequest?: PullRequestAccess;
  /**
   * Reads the same kind of change again, to see whether the walkthrough is out of date. Not used for pull
   * requests, which are checked for new commits instead.
   */
  readCurrent: () => Promise<ChangeSet>;
  colorLines: (path: string, lines: string[]) => Promise<CodePiece[][] | undefined>;
  open: (request: OpenRequest) => Promise<void>;
  post: (message: ExtensionMessage) => void;
  lastAgentId?: string | undefined;
  /** Called when a walkthrough starts, to remember the choice. */
  onAgentChosen?: (agentId: string) => void;
  /** Called when a walkthrough ends, whether or not it is complete. */
  onFinished?: (summary: RunSummary) => void;
  /** Called when looking for prompts fails. The review continues without them. */
  onPromptSearchFailed?: (error: unknown) => void;
  /** A saved walkthrough to show, instead of creating one. */
  saved?: Walkthrough;
  /** Called when the walkthrough is complete, and with `isUpdate` when only its progress changed. */
  save: (saved: SavedWalkthrough, isUpdate: boolean) => Promise<void>;
  /** Asks for confirmation, then deletes the saved walkthrough. */
  deleteSaved: (id: string) => Promise<void>;
  /** Starts a separate review of the same source. */
  createNew: () => Promise<void>;
  close: () => void;
}

/** How a run went. Contains no code, so it can be logged. */
export interface RunSummary {
  agent: string;
  state: Walkthrough['state'];
  steps: { ready: number; failed: number; pending: number };
  changedLines: number;
  outlineSeconds?: number;
  seconds: number;
  /** Whether the agent gave a source for the reasons, and whether it was found. */
  reasonSources: CreateResult['reasonSources'];
  usage?: AgentUsage;
  problem?: { code: string; message: string; cause?: string };
}

interface ColoredFile {
  rows: FileRows;
  before: CodePiece[][] | undefined;
  after: CodePiece[][] | undefined;
}

/** Runs one review and keeps its state, so the panel can be hidden and shown again. Knows nothing of VS Code. */
export class ReviewController {
  readonly #options: ReviewControllerOptions;
  /** Stops the agent. */
  readonly #cancel = new AbortController();
  /** Stops everything, when the panel closes. */
  readonly #closed = new AbortController();
  readonly #agents = new Map<AgentConnector, Promise<AgentOption[]>>();
  #prompts: FoundPrompt[] | undefined;
  #promptSearch: Promise<void> | undefined;
  #outlineTime: number | undefined;
  #lastLookup: Lookup | undefined;
  #review: Review;
  #isRunning = false;
  #walkthrough: Walkthrough | undefined;
  #problem: Problem | undefined;
  #visited: string[] = [];
  #current: string | undefined;
  #isSaved = false;
  #isSaving = false;
  #needsSave = false;
  #isRestored = false;
  #comments: CommentsView | undefined;
  #newCommits: NewCommits | undefined;
  readonly #submit: SubmitFlow | undefined;
  #hasNewerVersion = false;
  #outdated: OutdatedView = { walkthrough: false, steps: [] };
  readonly #files = new Map<string, Promise<ColoredFile>>();
  readonly #stepFiles = new Map<string, FileView[]>();
  readonly #uncoveredFiles = new Map<string, FileView>();
  readonly #shownRows = new Map<string, RowRange[]>();

  constructor(options: ReviewControllerOptions) {
    this.#options = options;
    this.#review = options.review;
    const { source, pullRequest: details } = options.review.changeSet;
    if (options.pullRequest && source.kind === 'pullRequest' && details) {
      this.#submit = new SubmitFlow({
        ...{ source, details, submitter: options.pullRequest.submitter },
        listDrafts: () => this.#listDrafts(),
        show: (submit) => options.post({ type: 'showSubmit', submit }),
        onPosted: async () => {
          // The posted comments now appear among the others.
          this.#comments = undefined;
          await Promise.all([this.#draftsChanged(), this.#showComments()]);
        },
      });
    }
    if (options.saved) {
      this.#walkthrough = options.saved;
      this.#visited = options.saved.progress.visited;
      this.#current = options.saved.progress.current;
      this.#isSaved = true;
    }
  }

  /** The ID under which the walkthrough is saved, if it is. */
  get savedId(): string | undefined {
    return this.#isSaved ? this.#walkthrough?.id : undefined;
  }

  /** Whether nothing has been sent to an agent yet. */
  get isOnStartScreen(): boolean {
    return !this.#walkthrough && !this.#isRunning;
  }

  /** Handles a message that has already been checked against its schema. */
  async handle(message: PanelMessage): Promise<void> {
    switch (message.type) {
      case 'ready':
        await this.#showCurrentState();
        void this.#showComments();
        void this.refreshDrafts();
        if (this.#options.saved) return this.#restore(this.#options.saved);
        return (this.#promptSearch ??= this.#findPrompts());
      case 'start':
        return this.#start(message);
      case 'cancel':
        // On the start screen there is nothing to stop, so cancelling closes the panel.
        if (!this.#walkthrough && !this.#isRunning) this.#options.close();
        return this.#cancel.abort();
      case 'visitStep':
        return this.#visitStep(message.stepId);
      case 'showMoreLines':
        return this.#showMoreLines(message);
      case 'openInEditor':
        return this.#openInEditor(message);
      case 'createNew':
        return this.#options.createNew();
      case 'openOnGitHub':
        return this.#options.pullRequest?.openOnGitHub(
          message.isReview ? this.#submit?.postedUrl : undefined,
        );
      case 'openSubmit':
        return this.#submit?.open(message.isNew);
      case 'submitReview':
        return this.#submit?.submit(message);
      case 'checkSubmission':
        return this.#submit?.check();
      case 'loadComments':
        return this.#reloadComments();
      case 'signIn':
        return this.#signIn();
      case 'approveSignIn':
        return this.#options.pullRequest?.openOnGitHub(message.url);
      case 'showUncovered':
        return this.#showUncovered(message.path);
      case 'saveDraft':
        return this.#saveDraft(message);
      case 'deleteDraft':
        return this.#deleteDraft(message.draftId);
      case 'deleteWalkthrough':
        if (this.savedId !== undefined) await this.#options.deleteSaved(this.savedId);
        return;
    }
  }

  dispose(): void {
    this.#closed.abort();
    this.#cancel.abort();
  }

  /** Prepares the code of a saved walkthrough, once. The agent is not involved. */
  async #restore({ steps }: Walkthrough): Promise<void> {
    if (this.#isRestored) return;
    this.#isRestored = true;
    await Promise.all([this.#prepareSteps(steps), this.checkOutdated()]);
  }

  /** Call when files or the repository may have changed. */
  async checkOutdated(): Promise<void> {
    const reviewed = this.#walkthrough;
    if (!reviewed?.overview) return;
    if (this.#options.pullRequest) return this.#checkNewCommits(this.#options.pullRequest);
    let outdated: OutdatedView;
    try {
      const current = await this.#options.readCurrent();
      outdated = findOutdated(reviewed.changeSet, reviewed.steps, current);
    } catch (error) {
      // For example, a merge started and left conflicts. The changes are certainly different then.
      if (!(error instanceof WalkthroughError)) throw error;
      outdated = { walkthrough: true, steps: this.#outdated.steps };
    }
    if (JSON.stringify(outdated) === JSON.stringify(this.#outdated)) return;
    this.#outdated = outdated;
    this.#options.post({ type: 'outdated', outdated });
  }

  async #checkNewCommits({ hasNewCommits }: PullRequestAccess): Promise<void> {
    try {
      this.#newCommits = (await hasNewCommits(this.#closed.signal)) ? 'found' : 'none';
    } catch (error) {
      if (this.#closed.signal.aborted) return;
      if (!(error instanceof WalkthroughError)) throw error;
      // For example, without a connection. The walkthrough can still be read.
      this.#newCommits = 'unknown';
    }
    this.#options.post({ type: 'newCommits', newCommits: this.#newCommits });
  }

  /** Loads the comments once, and shows them again whenever the panel has been hidden. */
  async #showComments(): Promise<void> {
    const { pullRequest, post } = this.#options;
    if (!pullRequest) return;
    if (this.#comments) return post({ type: 'comments', comments: this.#comments });
    const show = (comments: CommentsView) => {
      this.#comments = comments;
      post({ type: 'comments', comments });
    };
    show({ state: 'loading' });
    try {
      show({ state: 'loaded', ...(await pullRequest.loadThreads(this.#closed.signal)) });
    } catch (error) {
      if (this.#closed.signal.aborted) return;
      const problem =
        error instanceof WalkthroughError
          ? toProblem(error)
          : {
              message: 'Something unexpected went wrong.',
              whatToDo: 'Open them on GitHub instead.',
            };
      show({ state: 'failed', problem });
    }
  }

  async #reloadComments(): Promise<void> {
    if (this.#comments?.state !== 'failed') return;
    this.#comments = undefined;
    await this.#showComments();
  }

  /** Then repeats what failed without it. */
  async #signIn(): Promise<void> {
    try {
      await this.#options.pullRequest?.signIn();
    } catch (error) {
      // They closed the question. The problem and its button are still shown.
      if (error instanceof WalkthroughError) return;
      throw error;
    }
    const checkAgain = this.#newCommits === 'unknown' ? this.checkOutdated() : undefined;
    await Promise.all([this.#reloadComments(), this.#submit?.retry(), checkAgain]);
  }

  /** Shows the drafts as they are on disk, because another window can change them too. */
  async refreshDrafts(): Promise<void> {
    const { post } = this.#options;
    if (!this.#pullRequestId()) return;
    try {
      const { drafts, unreadable } = await this.#listDrafts();
      post({ type: 'drafts', drafts: drafts.map(toDraftView), unreadable });
    } catch (error) {
      if (!(error instanceof WalkthroughError)) throw error;
      post({ type: 'showError', problem: toProblem(error) });
    }
  }

  async #listDrafts(): Promise<{ drafts: PlacedDraft[]; unreadable: number }> {
    const { pullRequest } = this.#options;
    const id = this.#pullRequestId();
    if (!pullRequest || !id) return { drafts: [], unreadable: 0 };
    const { drafts, unreadable } = await pullRequest.drafts.list(id);
    const placed = drafts.map((draft) => {
      const location = placeDraft(draft, this.#review);
      return { draft, ...(location && { location }) };
    });
    return { drafts: placed, unreadable };
  }

  async #saveDraft(message: Extract<PanelMessage, { type: 'saveDraft' }>): Promise<void> {
    const { editorId } = message;
    try {
      await this.#writeDraft(message);
      await this.#draftsChanged();
      this.#options.post({ type: 'draftSaved', editorId });
    } catch (error) {
      if (!(error instanceof WalkthroughError)) throw error;
      this.#options.post({ type: 'draftSaved', editorId, problem: toProblem(error) });
    }
  }

  async #writeDraft(message: Extract<PanelMessage, { type: 'saveDraft' }>): Promise<void> {
    const { editorId, draftId, location, body } = message;
    const { source } = this.#review.changeSet;
    const { pullRequest } = this.#options;
    if (!pullRequest || source.kind !== 'pullRequest') return;
    if (body.trim() === '' || body.length > MAX_COMMENT_LENGTH) {
      throw new WalkthroughError(
        body.trim() === '' ? 'The comment is empty.' : 'The comment is too long for GitHub.',
        body.trim() === ''
          ? 'Write something first.'
          : `Shorten it to ${MAX_COMMENT_LENGTH.toLocaleString('en')} characters.`,
      );
    }
    const text = { body, updatedAt: new Date().toISOString() };
    const { drafts } = pullRequest;
    if (!location) {
      const known = (await drafts.list(source)).drafts.find(({ id }) => id === draftId);
      if (known) return drafts.update({ ...known, ...text });
      throw new WalkthroughError(
        'This draft no longer exists.',
        'Copy its text if you still need it, then write a new comment.',
      );
    }
    const lineText = findLineText(this.#review, location);
    if (lineText === undefined) {
      throw new WalkthroughError(
        'GitHub does not accept a comment on these lines.',
        'Choose changed lines, or lines close to them.',
      );
    }
    const { owner, repo, number, head } = source;
    const draft: DraftComment = {
      ...{ id: draftId ?? editorId, owner, repo, number, head, location, lineText },
      ...text,
    };
    return draftId === undefined ? drafts.add(draft) : drafts.update(draft);
  }

  async #deleteDraft(id: string): Promise<void> {
    try {
      await this.#options.pullRequest?.drafts.delete(id);
    } catch (error) {
      if (!(error instanceof WalkthroughError)) throw error;
      this.#options.post({ type: 'showError', problem: toProblem(error) });
    }
    await this.#draftsChanged();
  }

  async #draftsChanged(): Promise<void> {
    await this.refreshDrafts();
    this.#options.pullRequest?.onDraftsChanged?.();
  }

  #pullRequestId(): PullRequestId | undefined {
    const { source } = this.#review.changeSet;
    return source.kind === 'pullRequest' ? source : undefined;
  }

  #pullRequestView(): PullRequestView | undefined {
    const { source, pullRequest, files } = this.#options.review.changeSet;
    if (source.kind !== 'pullRequest' || !pullRequest) return undefined;
    const { title, description, author, state, totals } = pullRequest;
    const { baseBranch, headBranch, missingCommitMessages } = pullRequest;
    return {
      ...{ title, description, author, state, totals },
      ...{ baseBranch, headBranch, missingCommitMessages },
      version: source.head.slice(0, 7),
      hasNewerVersion: this.#hasNewerVersion,
      ...(!hasSameTotals(files, pullRequest.totals) && { differentTotals: countTotals(files) }),
    };
  }

  /** Call when the models that VS Code offers have changed, which often happens just after it starts. */
  async refreshModels(): Promise<void> {
    if (this.#agents.size === 0 || this.#isRunning || this.#walkthrough) return;
    for (const connector of this.#agents.keys()) {
      if (connector.kind === 'vscode-model') this.#agents.delete(connector);
    }
    await this.#showCurrentState();
  }

  async #showCurrentState(): Promise<void> {
    if (this.#walkthrough) {
      this.#options.post({ type: 'showWalkthrough', walkthrough: this.#view(this.#walkthrough) });
      return;
    }
    const agents = await this.#loadAgents();
    if (this.#walkthrough) return;
    const { review, maxChangedLines, lastAgentId } = this.#options;
    const pullRequest = this.#pullRequestView();
    this.#options.post({
      type: 'showStart',
      start: {
        ...describeSource(review.changeSet),
        baseTokens: estimateTokens(
          review.changeSet.commits.map(({ sha, message }) => sha + message).join(''),
        ),
        maxChangedLines,
        ...(lastAgentId !== undefined && { lastAgentId }),
        ...(pullRequest && { pullRequest }),
        agents: agents.map(({ option }) => ({
          id: option.id,
          label: option.label,
          tokenLimit: materialTokenLimit(option),
          ...(option.unavailable && { unavailable: toProblem(option.unavailable) }),
        })),
        files: review.changeSet.files.map((file) => this.#fileChoice(file)),
        ...(this.#prompts && {
          prompts: this.#prompts.map((prompt) => ({ ...prompt, time: prompt.time.toISOString() })),
        }),
      },
    });
  }

  /** Runs after the start screen is shown, so that a slow search does not hold it up. */
  async #findPrompts(): Promise<void> {
    if (this.#walkthrough || this.#isRunning) return;
    try {
      this.#prompts = await this.#searchPrompts();
    } catch (error) {
      this.#prompts = [];
      this.#options.onPromptSearchFailed?.(error);
    }
    if (this.#isRunning || this.#cancel.signal.aborted) return;
    await this.#showCurrentState();
  }

  async #searchPrompts(): Promise<FoundPrompt[]> {
    const { git, review, connectors } = this.#options;
    // Branches and commits may be other people's work, and have commit messages instead.
    if (review.changeSet.source.kind !== 'uncommitted') return [];
    const since = await readLastCommitTime(git, this.#cancel.signal);
    const query = {
      repoRoot: review.changeSet.repoRoot,
      changes: includedFiles(review.changeSet).map((file) => ({
        path: filePath(file),
        addedLines: file.blocks
          .flatMap((block) => block.lines)
          .filter((line) => line.type === 'added')
          .map((line) => line.text),
      })),
      ...(since && { since }),
    };
    const found = connectors.map(async (connector) => (await connector.findPrompts?.(query)) ?? []);
    return (await Promise.all(found)).flat();
  }

  /** Only prompts that were shown to the developer can be sent, with the text they saw last. */
  #keptPrompts(kept: { id: string; text: string }[]): Background['prompts'] {
    return (this.#prompts ?? []).flatMap(({ id, conversationId, time }) => {
      const text = kept.find((prompt) => prompt.id === id)?.text.trim();
      return text ? [{ conversationId, time: time.toISOString(), text }] : [];
    });
  }

  async #loadAgents() {
    const found = this.#options.connectors.map(async (connector) => {
      const options = this.#agents.get(connector) ?? connector.discover();
      this.#agents.set(connector, options);
      return (await options).map((option) => ({ option, connector }));
    });
    return (await Promise.all(found)).flat();
  }

  #fileChoice(file: ChangedFile): FileChoice {
    const { status } = file;
    return {
      path: filePath(file),
      oldPath: file.oldPath,
      kind: file.kind,
      changedLines: file.blocks.reduce((total, block) => total + block.lines.length, 0),
      tokens: estimateTokens(describeChanges(file, this.#options.review.hunks)),
      included: status.state === 'included',
      canInclude: status.state === 'included' || status.reason === 'generated',
      ...(status.state === 'excluded' && { reason: status.reason }),
    };
  }

  async #start(message: Extract<PanelMessage, { type: 'start' }>) {
    const { agentId, excludedPaths, note, prompts, pullRequest: choices } = message;
    if (this.#isRunning || this.#walkthrough) return;
    this.#isRunning = true;
    try {
      const chosen = (await this.#loadAgents()).find(({ option }) => option.id === agentId);
      if (!chosen) {
        throw new WalkthroughError('That agent is not available.', 'Choose a different agent.');
      }
      const { git, review, maxChangedLines, pullRequest } = this.#options;
      if (pullRequest && !choices?.useOlderVersion) {
        await this.#checkNewCommits(pullRequest);
        if (this.#closed.signal.aborted) return;
        // Cancelled before anything was sent, as on the start screen.
        if (this.#cancel.signal.aborted) return this.#options.close();
        if (this.#newCommits === 'found') {
          this.#hasNewerVersion = true;
          return await this.#showCurrentState();
        }
      }
      this.#review = withExcludedFiles(review, new Set(excludedPaths));
      this.#options.onAgentChosen?.(agentId);
      const startTime = Date.now();
      const result = await createWalkthrough({
        git,
        review: this.#review,
        background: {
          prompts: this.#keptPrompts(prompts),
          ...(note.trim() !== '' && { note: note.trim() }),
          ...(pullRequest &&
            choices && {
              useTitle: choices.useTitle,
              useDescription: choices.useDescription,
            }),
        },
        connector: chosen.connector,
        agent: chosen.option,
        maxChangedLines,
        signal: this.#cancel.signal,
        onUpdate: (update) => this.#update(update),
        onLookup: (lookup) => {
          this.#lastLookup = lookup;
          this.#options.post({ type: 'lookedUp', lookup });
        },
      });
      const { walkthrough, error } = result;
      this.#walkthrough = walkthrough;
      this.#options.onFinished?.(summarize(result, startTime, this.#outlineTime));
      if (error && error.code !== 'cancelled') this.#showProblem(toProblem(error));
      if (walkthrough.state === 'complete') await this.#save();
      // For a pull request, this was checked just before it started.
      if (!pullRequest) await this.checkOutdated();
    } catch (error) {
      if (this.#cancel.signal.aborted) return;
      if (!(error instanceof WalkthroughError)) throw error;
      this.#showProblem(toProblem(error));
    } finally {
      this.#isRunning = false;
    }
  }

  /** Saves the latest state. Changes made during a save are saved together afterwards. */
  async #save(): Promise<void> {
    this.#needsSave = true;
    if (this.#isSaving) return;
    this.#isSaving = true;
    try {
      while (this.#needsSave) {
        this.#needsSave = false;
        const progress = {
          visited: this.#visited,
          ...(this.#current !== undefined && { current: this.#current }),
        };
        const walkthrough = { ...this.#walkthrough!, progress };
        await this.#options.save({ walkthrough, review: this.#review }, this.#isSaved);
        if (this.#isSaved) continue;
        this.#isSaved = true;
        this.#options.post({ type: 'stateChanged', ...this.#progress(walkthrough) });
      }
    } catch (error) {
      if (!(error instanceof WalkthroughError)) throw error;
      this.#showProblem(toProblem(error));
    } finally {
      this.#isSaving = false;
    }
  }

  #showProblem(problem: Problem): void {
    // Before there is a walkthrough, the developer can correct the start screen and try again.
    if (this.#walkthrough) this.#problem = problem;
    this.#options.post({ type: 'showError', problem });
  }

  #update(walkthrough: Walkthrough): void {
    const previous = this.#walkthrough;
    this.#walkthrough = walkthrough;
    if (walkthrough.overview) this.#outlineTime ??= Date.now();
    if (!previous || (!previous.overview && walkthrough.overview)) {
      this.#options.post({ type: 'showWalkthrough', walkthrough: this.#view(walkthrough) });
      void this.#prepareSteps(walkthrough.steps);
      return;
    }
    for (const step of walkthrough.steps) {
      const before = previous.steps.find((candidate) => candidate.id === step.id);
      if (before?.status !== step.status) this.#postStep(step);
    }
    this.#options.post({ type: 'stateChanged', ...this.#progress(walkthrough) });
  }

  /** Shows each step's code as soon as it is ready, before the agent has explained the step. */
  async #prepareSteps(steps: Step[]): Promise<void> {
    for (const { id } of steps) {
      await this.#prepareStep(id);
      if (this.#cancel.signal.aborted) return;
    }
  }

  async #prepareStep(stepId: string): Promise<void> {
    const step = this.#findStep(stepId);
    if (!step) return;
    const blockIds = new Set(step.refs.map((ref) => ref.blockId));
    const files = this.#review.changeSet.files.filter((file) =>
      file.blocks.some((block) => blockIds.has(block.id)),
    );
    const views = await Promise.all(files.map((file) => this.#fileView(stepId, step.refs, file)));
    this.#stepFiles.set(stepId, views);
    this.#postStep(this.#findStep(stepId)!);
  }

  async #showUncovered(path: string): Promise<void> {
    const file = this.#findFile(UNCOVERED, path);
    if (!file) return;
    const view = await this.#fileView(UNCOVERED, this.#refsOf(UNCOVERED), file);
    this.#uncoveredFiles.set(path, view);
    this.#options.post({ type: 'uncoveredFile', file: view });
  }

  async #fileView(pageId: string, refs: CodeReference[], file: ChangedFile): Promise<FileView> {
    const path = filePath(file);
    const { rows, before, after } = await this.#coloredFile(file);
    const diff = selectStepRows(rows, refs, this.#shownRows.get(rowsKey(pageId, path)));
    return {
      ...diff,
      canOpenFile: this.#canOpen(file),
      ...(this.#options.pullRequest && { commentable: this.#commentable(path) }),
      rows: diff.rows.map((row) => {
        if (row.type === 'gap') return row;
        const colored =
          row.newLine !== undefined ? after?.[row.newLine - 1] : before?.[row.oldLine! - 1];
        return { ...row, content: colored ?? [{ text: row.content.replace(/\r$/, '') }] };
      }),
    };
  }

  #commentable(path: string): NonNullable<FileView['commentable']> {
    const ranges = (side: 'before' | 'after') =>
      commentableSections(this.#review, path, side).map((lines): [number, number] => [
        lines[0]!.line,
        lines.at(-1)!.line,
      ]);
    return { before: ranges('before'), after: ranges('after') };
  }

  #coloredFile(file: ChangedFile): Promise<ColoredFile> {
    const path = filePath(file);
    const known = this.#files.get(path);
    if (known) return known;
    const load = async (): Promise<ColoredFile> => {
      const rows = buildFileRows(this.#review, file);
      // Colors depend on the lines above, so they need the whole file.
      if (rows.breaks.size > 0) return { rows, before: undefined, after: undefined };
      const linesWithout = (type: 'added' | 'removed') =>
        rows.rows.filter((row) => row.type !== type).map((row) => row.text.replace(/\r$/, ''));
      const [before, after] = await Promise.all([
        this.#options.colorLines(file.oldPath ?? path, linesWithout('added')),
        this.#options.colorLines(path, linesWithout('removed')),
      ]);
      return { rows, before, after };
    };
    const loading = load();
    this.#files.set(path, loading);
    return loading;
  }

  async #visitStep(stepId: string): Promise<void> {
    if (!this.#walkthrough || !this.#findStep(stepId)) return;
    if (this.#current === stepId && this.#visited.includes(stepId)) return;
    this.#current = stepId;
    if (!this.#visited.includes(stepId)) this.#visited = [...this.#visited, stepId];
    this.#options.post({ type: 'stateChanged', ...this.#progress(this.#walkthrough) });
    if (this.#isSaved || this.#isSaving) await this.#save();
  }

  async #showMoreLines(message: Extract<PanelMessage, { type: 'showMoreLines' }>): Promise<void> {
    const { stepId, path, from, to } = message;
    if (!this.#findFile(stepId, path)) return;
    const key = rowsKey(stepId, path);
    this.#shownRows.set(key, [...(this.#shownRows.get(key) ?? []), { from, to }]);
    await (stepId === UNCOVERED ? this.#showUncovered(path) : this.#prepareStep(stepId));
  }

  async #openInEditor(message: Extract<PanelMessage, { type: 'openInEditor' }>): Promise<void> {
    const { stepId, path, target } = message;
    const file = this.#findFile(stepId, path);
    if (!file || (target === 'file' && !this.#canOpen(file))) return;
    try {
      const readLines = await this.#codeReader();
      const read = async (name: string | null, version: 'before' | 'after') => {
        const lines = name === null ? undefined : await readLines(name, version);
        return lines ? lines.join('\n') : null;
      };
      const [before, after] = await Promise.all([
        read(file.oldPath, 'before'),
        read(file.newPath, 'after'),
      ]);
      const view =
        stepId === UNCOVERED
          ? this.#uncoveredFiles.get(path)
          : this.#stepFiles.get(stepId)?.find((candidate) => candidate.path === path);
      const rows = view?.rows ?? [];
      const own = rows.find((row) => row.type === 'added' || row.type === 'removed');
      const line = (own && own.type !== 'gap' && (own.newLine ?? own.oldLine)) || 1;
      await this.#options.open({ target, path, before, after, line });
    } catch (error) {
      if (!(error instanceof WalkthroughError)) throw error;
      this.#options.post({ type: 'showError', problem: toProblem(error) });
    }
  }

  async #codeReader() {
    const { before, contents } = this.#review;
    if (!before) {
      const access = await createFileAccess(this.#options.git, this.#review);
      return (path: string, version: 'before' | 'after') => access.readLines(path, version);
    }
    // The download of a pull request may be deleted by now.
    return (path: string, version: 'before' | 'after') => {
      const text = (version === 'before' ? before : contents).get(path);
      return Promise.resolve(text === undefined ? undefined : splitLines(text));
    };
  }

  /** In a branch or commit, the file in the working folder can be different from the reviewed one. */
  #canOpen(file: ChangedFile): boolean {
    return file.newPath !== null && this.#review.changeSet.source.kind === 'uncommitted';
  }

  /** Paths from the panel are only used if the step really covers that file. */
  #findFile(stepId: string, path: string): ChangedFile | undefined {
    const blockIds = this.#refsOf(stepId).map((ref) => ref.blockId);
    return this.#review.changeSet.files.find(
      (file) => filePath(file) === path && file.blocks.some((block) => blockIds.includes(block.id)),
    );
  }

  /** The code of a step, or the code that no step covers. */
  #refsOf(pageId: string): CodeReference[] {
    if (pageId !== UNCOVERED) return this.#findStep(pageId)?.refs ?? [];
    return (this.#walkthrough?.uncovered ?? []).filter((item) => 'blockId' in item);
  }

  #findStep(stepId: string): Step | undefined {
    return this.#walkthrough?.steps.find((step) => step.id === stepId);
  }

  #postStep(step: Step): void {
    this.#options.post({ type: 'stepChanged', step: this.#stepView(step) });
  }

  #stepView(step: Step): StepView {
    const files = this.#stepFiles.get(step.id);
    return { step, ...(files && { files }) };
  }

  #progress(walkthrough: Walkthrough): ProgressView {
    return {
      state: walkthrough.state,
      visited: this.#visited,
      uncovered: summarizeUncovered(walkthrough),
      isSaved: this.#isSaved,
    };
  }

  #view(walkthrough: Walkthrough): WalkthroughView {
    return {
      ...describeSource(walkthrough.changeSet),
      agent: walkthrough.agent.model,
      ...(walkthrough.overview && { overview: walkthrough.overview }),
      files: walkthrough.changeSet.files
        .filter((file) => file.status.state === 'included')
        .map((file) => ({ path: filePath(file), oldPath: file.oldPath, kind: file.kind })),
      steps: walkthrough.steps.map((step) => this.#stepView(step)),
      outdated: this.#outdated,
      ...(this.#current !== undefined && { current: this.#current }),
      ...(this.#problem && { problem: this.#problem }),
      ...(this.#isRunning && { elapsedMs: Date.now() - Date.parse(walkthrough.createdAt) }),
      ...(this.#isRunning && this.#lastLookup && { lastLookup: this.#lastLookup }),
      ...(this.#newCommits && { newCommits: this.#newCommits }),
      ...this.#progress(walkthrough),
    };
  }
}

function summarize(
  { walkthrough, reasonSources, usage, error }: CreateResult,
  startTime: number,
  outlineTime: number | undefined,
): RunSummary {
  const { agent, state, steps, changeSet } = walkthrough;
  const count = (status: Step['status']) => steps.filter((step) => step.status === status).length;
  const seconds = (time: number) => Math.round((time - startTime) / 100) / 10;
  // The message of the cause may contain code or account details, so only its kind is kept.
  const cause = error?.cause as { name?: string; code?: unknown } | undefined;
  return {
    agent: agent.model,
    state,
    steps: { ready: count('ready'), failed: count('failed'), pending: count('pending') },
    changedLines: countIncludedLines(changeSet),
    ...(outlineTime !== undefined && { outlineSeconds: seconds(outlineTime) }),
    seconds: seconds(Date.now()),
    reasonSources,
    ...(usage && { usage }),
    ...(error && {
      problem: {
        code: error.code,
        message: error.message,
        ...(cause && { cause: [cause.name, cause.code].filter(Boolean).join(' ') }),
      },
    }),
  };
}

const rowsKey = (stepId: string, path: string): string => JSON.stringify([stepId, path]);
