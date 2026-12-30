import { readPullRequestChanges, type Review } from '../core/git/change-set.ts';
import type { ChangedFile, PullRequest } from '../core/walkthrough/model.ts';
import type { GetSession, GitHubClient } from './client.ts';
import { downloadCommits, type Download, type DownloadOptions } from './download.ts';
import type { PullRequestLink } from './pull-request-link.ts';

export interface ReadPullRequestOptions extends Pick<
  DownloadOptions,
  'folder' | 'gitPath' | 'signal' | 'remote'
> {
  client: GitHubClient;
  getSession: GetSession;
  link: PullRequestLink;
  generatedFiles?: string[];
}

export interface ReadPullRequest {
  review: Review;
  /** The code. The caller deletes it when it is no longer needed. */
  download: Download;
}

/** Reads the newest version of a pull request, as GitHub shows it. */
export async function readPullRequest(options: ReadPullRequestOptions): Promise<ReadPullRequest> {
  const { client, getSession, link, generatedFiles, signal, ...downloadOptions } = options;
  const details = await client.getPullRequest(link, signal);
  const [mergeBase, { commits, missing }] = await Promise.all([
    client.getMergeBase(details, signal),
    client.getCommits(details, signal),
  ]);
  const download = await downloadCommits({
    ...downloadOptions,
    link: details.link,
    commits: [mergeBase, details.head],
    session: await getSession(),
    signal,
  });
  try {
    const { git, repoRoot } = download;
    const review = await readPullRequestChanges(
      { git, repoRoot, signal, ...(generatedFiles && { generatedFiles }) },
      { kind: 'pullRequest', ...details.link, mergeBase, head: details.head },
      { ...details.pullRequest, missingCommitMessages: missing },
      commits,
    );
    return { review, download };
  } catch (error) {
    await download.delete().catch(() => undefined);
    throw error;
  }
}

/** Counts in the same way as GitHub, so that the totals can be compared. */
export function countTotals(files: ChangedFile[]): PullRequest['totals'] {
  const totals = { files: files.length, addedLines: 0, removedLines: 0 };
  for (const { kind, oldPath, newPath, blocks } of files) {
    if (kind === 'submodule') {
      // GitHub shows the commit that a submodule points to as one line.
      if (newPath !== null) totals.addedLines++;
      if (oldPath !== null) totals.removedLines++;
      continue;
    }
    for (const line of blocks.flatMap((block) => block.lines)) {
      if (line.type === 'added') totals.addedLines++;
      else totals.removedLines++;
    }
  }
  return totals;
}

/** Whether every change that GitHub counts is in the review. */
export function hasSameTotals(files: ChangedFile[], totals: PullRequest['totals']): boolean {
  const own = countTotals(files);
  return (
    own.files === totals.files &&
    own.addedLines === totals.addedLines &&
    own.removedLines === totals.removedLines
  );
}
