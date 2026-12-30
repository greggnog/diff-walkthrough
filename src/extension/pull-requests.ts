import * as vscode from 'vscode';
import { WalkthroughError } from '../core/errors.ts';
import type { DraftStore } from '../core/store/draft-store.ts';
import type { SubmissionStore } from '../core/store/submission-store.ts';
import type { ChangeSource } from '../core/walkthrough/model.ts';
import { GitHubClient } from '../github/client.ts';
import { removeLeftovers } from '../github/download.ts';
import { GitHubError } from '../github/errors.ts';
import {
  parsePullRequestLink,
  pullRequestUrl,
  type PullRequestLink,
} from '../github/pull-request-link.ts';
import { readPullRequest, type ReadPullRequest } from '../github/read-pull-request.ts';
import { ReviewSubmitter } from '../github/submit-review.ts';
import { gitHubSignIn } from './github-sign-in.ts';
import { plainMessage } from './plain-message.ts';
import { getGitPath } from './repository.ts';
import type { PullRequestAccess } from './review-controller.ts';

type PullRequestSource = Extract<ChangeSource, { kind: 'pullRequest' }>;

const { getSession } = gitHubSignIn;
const client = new GitHubClient(getSession);

/** Asks for a link. A link in the clipboard is filled in, and anything else in it is ignored. */
export async function askForLink(): Promise<PullRequestLink | undefined> {
  const copied = await vscode.env.clipboard.readText();
  const value = await vscode.window.showInputBox({
    title: 'Walk Through a Pull Request',
    prompt: 'Paste the link of a pull request on github.com',
    placeHolder: 'https://github.com/owner/repository/pull/123',
    ignoreFocusOut: true,
    ...(problemWith(copied) === undefined && { value: copied.trim() }),
    validateInput: (text) => (text.trim() === '' ? undefined : problemWith(text)),
  });
  return value === undefined || value.trim() === '' ? undefined : parsePullRequestLink(value);
}

function problemWith(text: string): string | undefined {
  try {
    parsePullRequestLink(text);
    return undefined;
  } catch (error) {
    if (!(error instanceof WalkthroughError)) throw error;
    return `${error.message} ${error.whatToDo}`;
  }
}

/** Reads a pull request, with a sign-in if needed. Returns undefined if the developer cancels. */
export async function openPullRequest(
  link: PullRequestLink,
  folder: string,
  generatedFiles: string[],
): Promise<ReadPullRequest | undefined> {
  await gitHubSignIn.signIn();
  await removeLeftovers(folder);
  const gitPath = await getGitPath();
  const read = () =>
    vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: plainMessage(`Reading pull request ${link.owner}/${link.repo}#${link.number}…`),
        cancellable: true,
      },
      async (_progress, token) => {
        const cancel = new AbortController();
        const listener = token.onCancellationRequested(() => cancel.abort());
        const { signal } = cancel;
        try {
          const options = { client, getSession, link, folder, gitPath, generatedFiles, signal };
          return await readPullRequest(options);
        } catch (error) {
          if (signal.aborted) return undefined;
          throw error;
        } finally {
          listener.dispose();
        }
      },
    );
  try {
    return await read();
  } catch (error) {
    if (!(error instanceof GitHubError) || error.failure !== 'sign-in') throw error;
    await gitHubSignIn.renew();
    return read();
  }
}

/** What an open review needs from GitHub later. */
export function pullRequestAccess(
  source: PullRequestSource,
  drafts: DraftStore,
  submissions: SubmissionStore,
  onDraftsChanged: () => void,
): PullRequestAccess {
  return {
    drafts,
    submitter: new ReviewSubmitter({ client, submissions, drafts }),
    onDraftsChanged,
    hasNewCommits: async (signal) =>
      (await client.getPullRequest(source, signal)).head !== source.head,
    loadThreads: (signal) => client.getThreads(source, source.head, signal),
    signIn: () => gitHubSignIn.restore(),
    openOnGitHub: async (page) => {
      const url = pullRequestUrl(source);
      const isSafe = page !== undefined && URL.parse(page)?.origin === new URL(url).origin;
      await vscode.env.openExternal(vscode.Uri.parse(isSafe ? page : url, true));
    },
  };
}
