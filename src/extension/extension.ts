import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { AgentConnector } from '../core/agent/connector.ts';
import { DEFAULT_MAX_CHANGED_LINES } from '../core/agent/create-walkthrough.ts';
import { WalkthroughError } from '../core/errors.ts';
import { readBranch, readCommit, readUncommitted, type Review } from '../core/git/change-set.ts';
import { DEFAULT_GENERATED_FILES } from '../core/git/generated-files.ts';
import { shortName } from '../core/git/refs.ts';
import { createGit } from '../core/git/run-git.ts';
import { DraftStore } from '../core/store/draft-store.ts';
import { SubmissionStore } from '../core/store/submission-store.ts';
import { WalkthroughStore } from '../core/store/walkthrough-store.ts';
import { GitHubError } from '../github/errors.ts';
import type { Download } from '../github/download.ts';
import type { PullRequestLink } from '../github/pull-request-link.ts';
import type { ChangeSource, Walkthrough } from '../core/walkthrough/model.ts';
import { describeSource } from './describe-source.ts';
import { colorLines } from './highlight.ts';
import { ReviewedDocuments } from './open-in-editor.ts';
import { openPanel, type PanelHost } from './panel-host.ts';
import { pickBranch, pickCommit } from './pick-source.ts';
import { plainMessage } from './plain-message.ts';
import { findRepository, selectRepository, type SelectedRepository } from './repository.ts';
import { askForLink, openPullRequest, pullRequestAccess } from './pull-requests.ts';
import { ReviewController, type ReviewControllerOptions } from './review-controller.ts';
import {
  confirmDelete,
  confirmDeleteAll,
  pickDraftAction,
  pickSaved,
} from './saved-walkthroughs.ts';
import { watchChanges } from './watch-changes.ts';

/** Lets the tests that run inside VS Code use a scripted agent, and act as the panel. */
export interface TestAccess {
  setConnectors(connectors: AgentConnector[]): void;
  latestController(): ReviewController | undefined;
  store: WalkthroughStore | undefined;
}

const LAST_AGENT = 'lastAgentId';

/** The parts of a review that depend on where its changes come from. */
interface ReviewTarget extends Pick<
  ReviewControllerOptions,
  'git' | 'readCurrent' | 'pullRequest'
> {
  rootUri: vscode.Uri;
  settings: vscode.WorkspaceConfiguration;
  store: () => WalkthroughStore;
  createNew: (current: ReviewController) => Promise<void>;
  watch?: (onChange: () => Promise<void>) => vscode.Disposable;
  onClose?: () => void;
}

export function activate(context: vscode.ExtensionContext): TestAccess | undefined {
  const log = vscode.window.createOutputChannel('Diff Walkthrough', { log: true });
  const documents = new ReviewedDocuments();
  let testConnectors: AgentConnector[] | undefined;
  let latest: ReviewController | undefined;
  const openReviews = new Set<{ controller: ReviewController; panel: PanelHost }>();
  // VS Code keeps this folder outside the repository. There is none when no folder is open.
  const store =
    context.storageUri && new WalkthroughStore(join(context.storageUri.fsPath, 'walkthroughs'));
  // Pull requests do not belong to a folder, so they are the same in every window.
  const pullRequestFolder = join(context.globalStorageUri.fsPath, 'pull-requests');
  const pullRequestStore = new WalkthroughStore(join(pullRequestFolder, 'walkthroughs'));
  const draftStore = new DraftStore(join(pullRequestFolder, 'drafts'));
  const submissionStore = new SubmissionStore(join(pullRequestFolder, 'submissions'));
  const stores = [...(store ? [store] : []), pullRequestStore];

  const reportError = (error: unknown) => {
    if (error instanceof GitHubError && error.link !== undefined) {
      const link = vscode.Uri.parse(error.link, true);
      void vscode.window
        .showErrorMessage(plainMessage(`${error.message} ${error.whatToDo}`), 'Open GitHub')
        .then((choice) => choice && vscode.env.openExternal(link));
      return;
    }
    if (error instanceof WalkthroughError) {
      void vscode.window.showErrorMessage(plainMessage(`${error.message} ${error.whatToDo}`));
      return;
    }
    log.error(error instanceof Error ? error : String(error));
    void vscode.window
      .showErrorMessage('Diff Walkthrough ran into an unexpected problem.', 'Show Log')
      .then((choice) => choice && log.show());
  };

  async function createConnectors(settings: vscode.WorkspaceConfiguration) {
    if (testConnectors) return testConnectors;
    const [{ ClaudeCodeConnector }, { VsCodeModelConnector }] = await Promise.all([
      import('../agents/claude-code/connector.ts'),
      import('../agents/vscode-model/connector.ts'),
    ]);
    return [
      new ClaudeCodeConnector({ claudePath: settings.get('claudePath', '') }),
      new VsCodeModelConnector(vscode),
    ];
  }

  /** Asks which repository to use, then returns what is needed to review a change in it. */
  async function prepare(sourceControl?: vscode.SourceControl) {
    const selected = await selectRepository(sourceControl);
    return selected && prepareFor(selected);
  }

  function prepareFor({ repository, gitPath }: SelectedRepository) {
    const repoRoot = repository.rootUri.fsPath;
    const settings = vscode.workspace.getConfiguration('diffWalkthrough', repository.rootUri);
    const git = createGit(repoRoot, gitPath);
    const generatedFiles = settings.get('generatedFiles', DEFAULT_GENERATED_FILES);
    return { repository, settings, git, options: { git, repoRoot, generatedFiles } };
  }
  type Prepared = ReturnType<typeof prepareFor>;

  async function reviewUncommitted(sourceControl?: vscode.SourceControl): Promise<void> {
    const prepared = await prepare(sourceControl);
    if (!prepared) return;
    await startReview(
      prepared,
      () => readUncommitted(prepared.options),
      'There are no uncommitted changes to review.',
    );
  }

  async function reviewBranch(): Promise<void> {
    const prepared = await prepare();
    const chosen = prepared && (await pickBranch(prepared.git));
    if (!chosen) return;
    await startReview(
      prepared,
      () => readBranch(prepared.options, chosen),
      `${shortName(chosen.head)} has no changes that are not in ${shortName(chosen.base)}.`,
    );
  }

  async function reviewCommit(): Promise<void> {
    const prepared = await prepare();
    const name = prepared && (await pickCommit(prepared.git));
    if (name === undefined || !prepared) return;
    await startReview(
      prepared,
      () => readCommit(prepared.options, name),
      'That commit does not change any files.',
    );
  }

  /** Reviews the same kind of change again, as it is now. */
  async function reviewAgain(prepared: Prepared, source: ChangeSource): Promise<void> {
    await startReview(prepared, () => readSource(prepared, source), 'There are no changes left.');
  }

  function readSource({ options }: Prepared, source: ChangeSource): Promise<Review> {
    switch (source.kind) {
      case 'uncommitted':
        return readUncommitted(options);
      case 'branch':
        return readBranch(options, source);
      case 'commit':
        return readCommit(options, source.sha);
      case 'pullRequest':
        throw new Error('Pull requests are not read from the open repository.');
    }
  }

  function requireStore(): WalkthroughStore {
    if (store) return store;
    throw new WalkthroughError(
      'Walkthroughs are saved for the folder that is open, and there is none.',
      'Open the folder of the repository in VS Code.',
    );
  }

  async function openSaved(requestedId?: string): Promise<void> {
    const choice =
      requestedId === undefined ? await pickSaved(stores, draftStore) : { id: requestedId };
    if (!choice) return;
    if ('onlyDrafts' in choice) {
      const { pullRequest, drafts } = choice.onlyDrafts;
      const action = await pickDraftAction(choice.onlyDrafts);
      if (action === 'open') await showPullRequest(pullRequest);
      if (action === 'delete') await deleteDrafts(drafts.map((draft) => draft.id));
      return;
    }
    const { id } = choice;
    const open = [...openReviews].find(({ controller }) => controller.savedId === id);
    if (open) {
      open.panel.show();
      return;
    }
    const isPullRequest = await pullRequestStore.has(id);
    const { walkthrough, review } = await (isPullRequest ? pullRequestStore : requireStore()).load(
      id,
    );
    const { source, repoRoot } = review.changeSet;
    const target =
      source.kind === 'pullRequest'
        ? pullRequestTarget(source, repoRoot)
        : localTarget(prepareFor(await findRepository(repoRoot)), source);
    // Without connectors, there is no way for it to reach an agent.
    openReview(target, review, [], walkthrough);
  }

  async function deleteDrafts(ids: string[]): Promise<void> {
    for (const id of ids) await draftStore.delete(id);
    refreshDrafts();
  }

  function refreshDrafts(): void {
    for (const { controller } of openReviews) controller.refreshDrafts().catch(reportError);
  }

  async function deleteAllSaved(): Promise<void> {
    if (!(await confirmDeleteAll(stores, draftStore))) return;
    for (const saves of stores) await saves.deleteAll();
    await draftStore.deleteAll();
    await submissionStore.deleteAll();
    refreshDrafts();
    for (const { controller, panel } of [...openReviews]) {
      if (controller.savedId !== undefined) panel.dispose();
    }
  }

  async function startReview(
    prepared: Prepared,
    read: () => Promise<Review>,
    nothingToReview: string,
  ): Promise<void> {
    const review = await read();
    if (review.changeSet.files.length === 0) {
      void vscode.window.showInformationMessage(plainMessage(nothingToReview));
      return;
    }
    const target = localTarget(prepared, review.changeSet.source);
    openReview(target, review, await createConnectors(prepared.settings));
  }

  function localTarget(prepared: Prepared, source: ChangeSource): ReviewTarget {
    const { repository, settings, git } = prepared;
    return {
      rootUri: repository.rootUri,
      settings,
      git,
      store: requireStore,
      readCurrent: async () => (await readSource(prepared, source)).changeSet,
      createNew: () => reviewAgain(prepared, source),
      // A commit never changes, but a branch can get new commits.
      ...(source.kind !== 'commit' && {
        watch: (onChange: () => Promise<void>) => watchChanges(repository, onChange),
      }),
    };
  }

  function pullRequestTarget(
    source: Extract<ChangeSource, { kind: 'pullRequest' }>,
    repoRoot: string,
    download?: Download,
  ): ReviewTarget {
    return {
      rootUri: vscode.Uri.file(repoRoot),
      settings: vscode.workspace.getConfiguration('diffWalkthrough'),
      git: download?.git ?? (() => Promise.reject(new Error('The download was deleted.'))),
      store: () => pullRequestStore,
      readCurrent: () => Promise.reject(new Error('Pull requests are checked on GitHub.')),
      pullRequest: pullRequestAccess(source, draftStore, submissionStore, refreshDrafts),
      createNew: async (current) => {
        const isOpened = await showPullRequest(source);
        // Nothing was sent from the start screen, so it has no further use.
        if (isOpened && current.isOnStartScreen) closeReview(current);
      },
      ...(download && {
        onClose: () =>
          void download.delete().catch(() => log.warn('A download will be deleted later.')),
      }),
    };
  }

  function closeReview(controller: ReviewController): void {
    [...openReviews].find((entry) => entry.controller === controller)?.panel.dispose();
  }

  async function reviewPullRequest(): Promise<void> {
    const link = await askForLink();
    if (link) await showPullRequest(link);
  }

  /** Returns whether a panel was opened. */
  async function showPullRequest(link: PullRequestLink): Promise<boolean> {
    const settings = vscode.workspace.getConfiguration('diffWalkthrough');
    const startTime = Date.now();
    const opened = await openPullRequest(
      link,
      join(pullRequestFolder, 'downloads'),
      settings.get('generatedFiles', DEFAULT_GENERATED_FILES),
    );
    if (!opened) return false;
    const { review, download } = opened;
    const { source, files, repoRoot } = review.changeSet;
    // No names, because they can be private.
    log.info(`Pull request read in ${(Date.now() - startTime) / 1000} s, ${files.length} files`);
    if (files.length === 0 || source.kind !== 'pullRequest') {
      await download.delete();
      void vscode.window.showInformationMessage('That pull request does not change any files.');
      return false;
    }
    const target = pullRequestTarget(source, repoRoot, download);
    openReview(target, review, await createConnectors(settings));
    return true;
  }

  function openReview(
    target: ReviewTarget,
    review: Review,
    connectors: AgentConnector[],
    saved?: Walkthrough,
  ): void {
    const { rootUri, settings, git, pullRequest } = target;
    const reviewId = randomUUID();
    let panel: PanelHost | undefined;
    const controller: ReviewController = new ReviewController({
      git,
      review,
      connectors,
      maxChangedLines: settings.get('maxChangedLines', DEFAULT_MAX_CHANGED_LINES),
      readCurrent: target.readCurrent,
      ...(pullRequest && { pullRequest }),
      colorLines,
      open: (request) => documents.open(reviewId, rootUri, request),
      post: (message) => panel?.post(message),
      lastAgentId: context.globalState.get<string>(LAST_AGENT),
      onAgentChosen: (agentId) => void context.globalState.update(LAST_AGENT, agentId),
      onFinished: (summary) => log.info(`Walkthrough ended: ${JSON.stringify(summary)}`),
      // The message could contain part of a conversation, so only the kind of error is logged.
      onPromptSearchFailed: (error) =>
        log.warn(`Looking for prompts failed: ${error instanceof Error ? error.name : 'unknown'}`),
      ...(saved && { saved }),
      save: (walkthrough, isUpdate) =>
        isUpdate ? target.store().update(walkthrough) : target.store().save(walkthrough),
      deleteSaved: async (id) => {
        const drafts = await confirmDelete(id, target.store(), draftStore);
        if (!drafts) return;
        await target.store().delete(id);
        await deleteDrafts(drafts);
        panel?.dispose();
      },
      createNew: () => target.createNew(controller),
      close: () => {
        panel?.dispose();
      },
    });
    latest = controller;
    const watcher = target.watch?.(() => controller.checkOutdated().catch(reportError));
    const modelListener = vscode.lm.onDidChangeChatModels(
      () => void controller.refreshModels().catch(reportError),
    );
    const opened = openPanel({
      title: `Walkthrough: ${describeSource(review.changeSet).title}`,
      extensionUri: context.extensionUri,
      onMessage: (message) => controller.handle(message),
      onUnexpectedError: reportError,
      onLoadFailed: () => {
        log.warn('The panel did not load.');
        void vscode.window.showErrorMessage(
          'The walkthrough panel could not load. This is usually a problem in VS Code. Close all VS Code windows, then open VS Code again.',
        );
      },
      onClose: () => {
        panel = undefined;
        openReviews.delete(entry);
        watcher?.dispose();
        modelListener.dispose();
        controller.dispose();
        documents.remove(reviewId);
        target.onClose?.();
      },
    });
    panel = opened;
    const entry = { controller, panel: opened };
    openReviews.add(entry);
  }

  context.subscriptions.push(
    log,
    documents.register(),
    new vscode.Disposable(() => {
      for (const { panel } of [...openReviews]) panel.dispose();
    }),
    vscode.commands.registerCommand(
      'diffWalkthrough.reviewUncommitted',
      (sourceControl?: vscode.SourceControl) => reviewUncommitted(sourceControl).catch(reportError),
    ),
    vscode.commands.registerCommand('diffWalkthrough.reviewBranch', () =>
      reviewBranch().catch(reportError),
    ),
    vscode.commands.registerCommand('diffWalkthrough.reviewCommit', () =>
      reviewCommit().catch(reportError),
    ),
    vscode.commands.registerCommand('diffWalkthrough.reviewPullRequest', () =>
      reviewPullRequest().catch(reportError),
    ),
    vscode.commands.registerCommand('diffWalkthrough.openSaved', (id?: string) =>
      openSaved(id).catch(reportError),
    ),
    vscode.commands.registerCommand('diffWalkthrough.deleteAll', () =>
      deleteAllSaved().catch(reportError),
    ),
  );

  if (context.extensionMode !== vscode.ExtensionMode.Test) return undefined;
  return {
    setConnectors: (connectors) => (testConnectors = connectors),
    latestController: () => latest,
    store,
  };
}
