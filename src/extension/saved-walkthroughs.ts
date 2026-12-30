import { basename } from 'node:path';
import * as vscode from 'vscode';
import {
  draftsDeletedWith,
  withoutWalkthrough,
  type PullRequestDrafts,
} from '../core/pull-request-review/kept-drafts.ts';
import type { DraftStore } from '../core/store/draft-store.ts';
import type { SavedList, WalkthroughStore } from '../core/store/walkthrough-store.ts';
import { describeSource } from './describe-source.ts';

/** A saved walkthrough, or a pull request that has only drafts. */
export type SavedChoice = { id: string } | { onlyDrafts: PullRequestDrafts };

/** Asks which one to open. Returns undefined if there is none, or the developer cancels. */
export async function pickSaved(
  stores: WalkthroughStore[],
  draftStore: DraftStore,
): Promise<SavedChoice | undefined> {
  const { walkthroughs, unreadable } = await listAll(stores);
  const { drafts } = await draftStore.list();
  const onlyDrafts = withoutWalkthrough(walkthroughs, drafts);
  if (walkthroughs.length === 0 && onlyDrafts.length === 0) {
    void vscode.window.showInformationMessage(
      unreadable === 0
        ? 'There are no saved walkthroughs of pull requests, or for this folder. A walkthrough is saved when it is complete.'
        : `None of the saved walkthroughs can be opened (${unreadable}). They are damaged, or come from a newer version of Diff Walkthrough.`,
    );
    return undefined;
  }
  const items = walkthroughs.map(
    ({ id, createdAt, agent, repoRoot, steps, visited, ...source }) => {
      const { title, details } = describeSource(source);
      const time = new Date(createdAt).toLocaleString([], {
        dateStyle: 'medium',
        timeStyle: 'short',
      });
      return {
        label: title,
        description: `${time}, ${visited} of ${steps} steps visited`,
        detail:
          source.source.kind === 'pullRequest'
            ? `${agent}. ${details}`
            : `${basename(repoRoot)}, ${agent}. ${details}`,
        choice: { id },
      };
    },
  );
  const draftItems = onlyDrafts.map((group) => ({
    label: `Pull request #${group.pullRequest.number}`,
    description: `${countDrafts(group.drafts.length)}, no saved walkthrough`,
    detail: `${group.pullRequest.owner}/${group.pullRequest.repo}`,
    choice: { onlyDrafts: group },
  }));
  const chosen = await vscode.window.showQuickPick([...items, ...draftItems], {
    title: 'Choose a saved walkthrough to open',
    matchOnDescription: true,
    matchOnDetail: true,
    ...(unreadable > 0 && { placeHolder: `${unreadable} more cannot be opened` }),
  });
  return chosen?.choice;
}

/** Asks what to do with drafts that have no walkthrough. */
export async function pickDraftAction({
  pullRequest: { owner, repo, number },
  drafts,
}: PullRequestDrafts): Promise<'open' | 'delete' | undefined> {
  const open = {
    label: 'Open the pull request again',
    detail: 'Your drafts appear once you start a walkthrough.',
    action: 'open' as const,
  };
  const remove = { label: `Delete ${countDrafts(drafts.length)}`, action: 'delete' as const };
  const title = `${countDrafts(drafts.length)} on ${owner}/${repo}#${number}`;
  const chosen = await vscode.window.showQuickPick([open, remove], { title });
  if (chosen?.action !== 'delete') return chosen?.action;
  const isConfirmed = await confirm(
    `Delete ${countDrafts(drafts.length)}?`,
    'They are not on GitHub, so they cannot be restored.',
    'Delete',
  );
  return isConfirmed ? 'delete' : undefined;
}

/** Returns the IDs of the drafts to delete with the walkthrough, or undefined if the developer cancels. */
export async function confirmDelete(
  id: string,
  store: WalkthroughStore,
  draftStore: DraftStore,
): Promise<string[] | undefined> {
  const [{ walkthroughs }, { drafts }] = await Promise.all([store.list(), draftStore.list()]);
  const lost = draftsDeletedWith(id, walkthroughs, drafts).map((draft) => draft.id);
  const isConfirmed = await confirm(
    lost.length === 0
      ? 'Delete this walkthrough?'
      : `Delete this walkthrough and ${countDrafts(lost.length)}?`,
    `Its explanations, code, and prompts are removed from this computer, and its tab closes. Your repository is not changed.${lost.length === 0 ? '' : ' Your drafts are not on GitHub, so they cannot be restored.'}`,
    'Delete',
  );
  return isConfirmed ? lost : undefined;
}

const countDrafts = (count: number): string =>
  count === 1 ? '1 draft comment' : `${count} draft comments`;

/** Returns false if there is nothing to delete, or the developer cancels. */
export async function confirmDeleteAll(
  stores: WalkthroughStore[],
  draftStore: DraftStore,
): Promise<boolean> {
  const { walkthroughs, unreadable } = await listAll(stores);
  const saved = await draftStore.list();
  const total = walkthroughs.length + unreadable;
  const draftCount = saved.drafts.length + saved.unreadable;
  if (total === 0 && draftCount === 0) {
    void vscode.window.showInformationMessage(
      'There are no saved walkthroughs of pull requests, or for this folder.',
    );
    return false;
  }
  const what = [
    ...(total > 0
      ? [total === 1 ? 'the saved walkthrough' : `all ${total} saved walkthroughs`]
      : []),
    ...(draftCount > 0 ? [countDrafts(draftCount)] : []),
  ];
  return confirm(
    `Delete ${what.join(' and ')}?`,
    `This covers all pull requests, and the folder or workspace that is open now, but not other folders. Tabs that show a saved walkthrough close. Your repository is not changed.${draftCount === 0 ? '' : ' Your drafts are not on GitHub, so they cannot be restored.'}`,
    'Delete All',
  );
}

async function listAll(stores: WalkthroughStore[]): Promise<SavedList> {
  const lists = await Promise.all(stores.map((store) => store.list()));
  return {
    walkthroughs: lists
      .flatMap(({ walkthroughs }) => walkthroughs)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    unreadable: lists.reduce((total, { unreadable }) => total + unreadable, 0),
  };
}

async function confirm(message: string, detail: string, action: string): Promise<boolean> {
  const options = { modal: true, detail };
  return (await vscode.window.showWarningMessage(message, options, action)) === action;
}
