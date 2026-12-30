import { findCommit } from './objects.ts';
import { splitList, type RunGit } from './run-git.ts';

export interface Branch {
  /** The full name, such as `refs/heads/main`. */
  ref: string;
  isCurrent: boolean;
  /** When its last commit was made, such as "2 days ago". */
  age: string;
  subject: string;
}

export interface CommitSummary {
  sha: string;
  subject: string;
  author: string;
  age: string;
}

export interface Branches {
  /** The current branch first, then the most recently changed. */
  branches: Branch[];
  /** The main branch of each remote, `origin` first. */
  remoteDefaults: string[];
}

const COMMIT_LIMIT = 200;

/** `refs/heads/main` as "main", and `refs/remotes/origin/main` as "origin/main". */
export const shortName = (ref: string): string => ref.replace(/^refs\/(heads|remotes)\//, '');

export async function listBranches(git: RunGit, signal?: AbortSignal): Promise<Branches> {
  const fields = ['refname', 'symref', 'HEAD', 'committerdate:relative', 'contents:subject'];
  const output = await git(
    [
      'for-each-ref',
      '--sort=-committerdate',
      `--format=${fields.map((field) => `%(${field})`).join('%00')}`,
      'refs/heads',
      'refs/remotes',
    ],
    { signal },
  );
  const branches: Branch[] = [];
  const remoteDefaults: string[] = [];
  for (const line of output.toString('utf8').split('\n')) {
    const [ref = '', target = '', head, age = '', subject = ''] = line.split('\0');
    if (ref === '') continue;
    // For example, refs/remotes/origin/HEAD stands for refs/remotes/origin/main.
    if (target === '') branches.push({ ref, isCurrent: head === '*', age, subject });
    else if (/^refs\/remotes\/[^/]+\/HEAD$/.test(ref)) remoteDefaults.push(target);
  }
  const isOrigin = (ref: string) => ref.startsWith('refs/remotes/origin/');
  return {
    branches: branches.sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent)),
    remoteDefaults: remoteDefaults.sort((a, b) => Number(isOrigin(b)) - Number(isOrigin(a))),
  };
}

const USUAL_BASES = ['origin/main', 'origin/master'].map((name) => `refs/remotes/${name}`);
USUAL_BASES.push('refs/heads/main', 'refs/heads/master');

/**
 * The branch that `head` was most likely started from. Remote branches come first, because a local copy
 * of the main branch is often behind, and other people's work would then look like part of the branch.
 */
export function suggestBase({ branches, remoteDefaults }: Branches, head: string) {
  const known = new Set(branches.map(({ ref }) => ref));
  return [...remoteDefaults, ...USUAL_BASES].find((ref) => ref !== head && known.has(ref));
}

/** The newest commits that the current branch contains. Empty if it has none yet. */
export async function listCommits(git: RunGit, signal?: AbortSignal): Promise<CommitSummary[]> {
  const head = await findCommit(git, 'HEAD', signal);
  if (head === undefined) return [];
  const output = await git(
    [
      'log',
      '-z',
      `--max-count=${COMMIT_LIMIT}`,
      '--format=%H%n%an%n%cr%n%s',
      '--encoding=UTF-8',
      '--no-show-signature',
      '--no-color',
      head,
      '--',
    ],
    { signal },
  );
  return splitList(output).map((entry) => {
    const [sha = '', author = '', age = '', subject = ''] = entry.split('\n');
    return { sha, author, age, subject };
  });
}

/** When the last commit was made, or undefined if there is none. */
export async function readLastCommitTime(git: RunGit, signal?: AbortSignal) {
  const head = await findCommit(git, 'HEAD', signal);
  if (head === undefined) return undefined;
  const format = ['--format=%ct', '--no-show-signature', '--no-color'];
  const output = await git(['log', '--max-count=1', ...format, head, '--'], { signal });
  return new Date(Number(output.toString('utf8').trim()) * 1000);
}
