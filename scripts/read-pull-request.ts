import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GitHubClient } from '../src/github/client.ts';
import { parsePullRequestLink } from '../src/github/pull-request-link.ts';
import { countTotals, hasSameTotals, readPullRequest } from '../src/github/read-pull-request.ts';

// Reads public pull requests without signing in, and compares them with GitHub's own totals. See R2 in
// specs/002-github-pr-review/research.md. Usage: node scripts/read-pull-request.ts <link> [<link> ...]
const links = process.argv.slice(2).map(parsePullRequestLink);
const getSession = () => Promise.resolve(undefined);
const client = new GitHubClient(getSession);
const folder = mkdtempSync(join(tmpdir(), 'diff-walkthrough-read-'));

async function read(link: (typeof links)[number]): Promise<void> {
  const name = `${link.owner}/${link.repo}#${link.number}`;
  const start = performance.now();
  try {
    const { review, download } = await readPullRequest({ client, getSession, link, folder });
    const seconds = ((performance.now() - start) / 1000).toFixed(1);
    await download.delete();
    const { files, commits, pullRequest } = review.changeSet;
    const { files: count, addedLines, removedLines } = countTotals(files);
    const same = hasSameTotals(files, pullRequest!.totals);
    const result = same ? 'same' : `DIFFERENT from ${JSON.stringify(pullRequest!.totals)}`;
    const kinds = [...new Set(files.map((file) => file.kind))].join(', ');
    console.log(
      `${name} (${pullRequest!.state}, ${pullRequest!.headBranch}): ${count} files +${addedLines} -${removedLines}, ` +
        `${commits.length} commits, ${kinds}. ${result}. ${seconds} s`,
    );
    if (!same) process.exitCode = 1;
  } catch (error) {
    console.log(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}

const queue = [...links];
const work = async () => {
  for (let link = queue.shift(); link; link = queue.shift()) await read(link);
};
await Promise.all([work(), work(), work()]);
rmSync(folder, { recursive: true, force: true });
