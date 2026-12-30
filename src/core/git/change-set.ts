import { createHash } from 'node:crypto';
import { lstat, readFile, readlink, realpath } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { WalkthroughError } from '../errors.ts';
import {
  filePath,
  type ChangedFile,
  type ChangeSet,
  type ChangeSource,
  type PullRequest,
} from '../walkthrough/model.ts';
import { DEFAULT_GENERATED_FILES, matchesAny } from './generated-files.ts';
import {
  blockIds,
  DIFF_OPTIONS,
  isBinary,
  parseDiff,
  parseUntrackedFile,
  withoutText,
  type DiffHunk,
  type ParsedFile,
} from './parse-diff.ts';
import { findCommit, listTree, readBlobs, requireCommit } from './objects.ts';
import { splitList, type RunGit } from './run-git.ts';

/** A change set, and the code that is needed to explain and show it. */
export interface Review {
  changeSet: ChangeSet;
  /** The commit, or empty tree, that the changes are compared with. */
  baseTree: string;
  /** The commit being reviewed. Left out for uncommitted changes, which are in the working folder. */
  headCommit?: string;
  /** Each file's diff with its surrounding lines, by the file's path. */
  hunks: Map<string, DiffHunk[]>;
  /** The changed files as they were when the review started, by path. Text files only. */
  contents: Map<string, string>;
  /**
   * The changed files as they were before, by their old path. Only for pull requests, whose code is not in a
   * repository of the developer.
   */
  before?: Map<string, string>;
}

/** The parts of a review that depend on where the changes come from. */
type ReviewParts = Omit<Review, 'changeSet' | 'hunks'> & {
  source: ChangeSource;
  parsed: ParsedFile[];
  commits?: ChangeSet['commits'];
};

export interface ReviewOptions {
  git: RunGit;
  repoRoot: string;
  generatedFiles?: string[];
  signal?: AbortSignal | undefined;
}

const MAX_ATTEMPTS = 3;

/** Reads staged, unstaged, and untracked changes. Changes nothing in the repository. */
export async function readUncommitted(options: ReviewOptions): Promise<Review> {
  const { git, signal } = options;
  await refuseConflicts(git, signal);
  const baseTree = await headOrEmptyTree(git, signal);

  // Files can be saved while they are being read. Reading the changes again afterwards shows whether the
  // diff and the file contents belong together.
  let changes = await listChanges(git, baseTree, signal);
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const { files, contents } = await readFiles(options, changes);
    const now = await listChanges(git, baseTree, signal);
    if (now.diff === changes.diff && sameItems(now.untracked, changes.untracked)) {
      const source = { kind: 'uncommitted' } as const;
      return createReview(options, { source, baseTree, parsed: files, contents });
    }
    changes = now;
  }
  throw new WalkthroughError(
    'The files kept changing while they were being read.',
    'Wait for other tools to finish writing files, then try again.',
  );
}

/**
 * Reads what a branch changed since it split from its base. Both are full names, such as
 * `refs/heads/main`, because a tag can have the same short name as a branch.
 */
export async function readBranch(
  options: ReviewOptions,
  { base, head }: { base: string; head: string },
): Promise<Review> {
  const { git, signal } = options;
  // One after the other, so that Git is not still running in the folder when one of them is refused.
  const baseCommit = await requireCommit(git, base, signal);
  const headCommit = await requireCommit(git, head, signal);
  const found = await git(['merge-base', baseCommit, headCommit], { signal, okCodes: [0, 1] });
  const mergeBase = found.toString('utf8').trim();
  if (mergeBase === '') {
    throw new WalkthroughError(
      'These branches have no shared history.',
      'Choose a different base branch. If this is a partial copy of the repository, run "git fetch --unshallow".',
    );
  }
  const source = { kind: 'branch', base, head, mergeBase } as const;
  const commits = await readMessages(options, [headCommit, `^${baseCommit}`]);
  return readCommitted(options, source, mergeBase, headCommit, commits);
}

/** Reads what one commit changed. A merge commit is compared with the branch that it was merged into. */
export async function readCommit(options: ReviewOptions, name: string): Promise<Review> {
  const { git, signal } = options;
  const sha = await requireCommit(git, name, signal);
  // Read from the commit itself, because `git log` hides parents that a partial copy does not have.
  const commit = (await git(['cat-file', 'commit', sha], { signal })).toString('utf8');
  const header = commit.slice(0, commit.indexOf('\n\n'));
  const parents = [...header.matchAll(/^parent (\S+)$/gm)].map((match) => match[1]!);
  const parent = parents[0] ?? null;
  if (parent !== null && (await findCommit(git, parent, signal)) === undefined) {
    throw new WalkthroughError(
      'The commit before this one is not in this copy of the repository.',
      'Run "git fetch --unshallow" to get the full history, then try again.',
    );
  }
  const source = { kind: 'commit', sha, parent, isMerge: parents.length > 1 } as const;
  const commits = await readMessages(options, ['--no-walk', sha]);
  return readCommitted(options, source, parent ?? (await emptyTree(git, signal)), sha, commits);
}

/** Reads what GitHub shows for a pull request, from a repository that has both of its versions. */
export async function readPullRequestChanges(
  options: ReviewOptions,
  source: Extract<ChangeSource, { kind: 'pullRequest' }>,
  pullRequest: PullRequest,
  commits: ChangeSet['commits'],
): Promise<Review> {
  const mergeBase = await requireCommit(options.git, source.mergeBase, options.signal);
  const head = await requireCommit(options.git, source.head, options.signal);
  const review = await readCommitted(options, source, mergeBase, head, commits);
  const before = await readTexts(
    options,
    mergeBase,
    review.changeSet.files,
    (file) => file.oldPath,
  );
  return { ...review, before, changeSet: { ...review.changeSet, pullRequest } };
}

/** Reads only from Git's own storage, so nothing is checked out and the working folder does not matter. */
async function readCommitted(
  options: ReviewOptions,
  source: ChangeSource,
  baseTree: string,
  headCommit: string,
  commits: ChangeSet['commits'],
): Promise<Review> {
  const { git, signal } = options;
  const diff = await git(['diff', ...DIFF_OPTIONS, baseTree, headCommit, '--'], { signal });
  const parsed = parseDiff(diff.toString('utf8'), blockIds());
  const files = parsed.map(({ file }) => file);
  const contents = await readTexts(options, headCommit, files, (file) => file.newPath);
  return createReview(options, { source, baseTree, headCommit, parsed, commits, contents });
}

/** The text files among the changed ones, as they are in a commit. */
async function readTexts(
  { git, signal }: ReviewOptions,
  commit: string,
  files: ChangedFile[],
  pathOf: (file: ChangedFile) => string | null,
): Promise<Map<string, string>> {
  const tree = await listTree(git, commit, signal);
  const objectIds = new Map<string, string>();
  for (const file of files) {
    const path = pathOf(file);
    const objectId = path === null ? undefined : tree.get(path);
    if (objectId === undefined || file.kind === 'binary' || file.kind === 'submodule') continue;
    objectIds.set(path!, objectId);
  }
  const blobs = await readBlobs(git, [...objectIds.values()], signal);
  const contents = new Map<string, string>();
  for (const [path, objectId] of objectIds) {
    const content = blobs.get(objectId)!;
    if (!isBinary(content)) contents.set(path, content.toString('utf8'));
  }
  return contents;
}

/** Oldest first, which is the order the work was done in. */
async function readMessages({ git, signal }: ReviewOptions, range: string[]) {
  const format = ['--format=%H%n%B', '--encoding=UTF-8', '--no-show-signature', '--no-color'];
  const output = await git(['log', '-z', '--topo-order', '--reverse', ...format, ...range, '--'], {
    signal,
  });
  return splitList(output).map((entry) => {
    const end = entry.indexOf('\n');
    return { sha: entry.slice(0, end), message: entry.slice(end + 1).trim() };
  });
}

interface Changes {
  diff: string;
  untracked: string[];
}

async function listChanges(git: RunGit, baseTree: string, signal?: AbortSignal): Promise<Changes> {
  const [diff, untracked] = await Promise.all([
    git(['diff', ...DIFF_OPTIONS, baseTree, '--'], { signal }),
    git(['ls-files', '--others', '--exclude-standard', '-z'], { signal }),
  ]);
  return { diff: diff.toString('utf8'), untracked: splitList(untracked) };
}

async function readFiles({ repoRoot }: ReviewOptions, changes: Changes) {
  const nextId = blockIds();
  const contents = new Map<string, string>();
  const isBehindLink = await linkCheck(repoRoot);
  const files: ParsedFile[] = [];

  for (const parsed of parseDiff(changes.diff, nextId)) {
    const { file } = parsed;
    if (file.newPath !== null && (await isBehindLink(file.newPath))) {
      files.push(behindLink(file));
      continue;
    }
    files.push(parsed);
    if (file.newPath === null || file.kind === 'binary' || file.kind === 'submodule') continue;
    const content = await readRegularFile(join(repoRoot, file.newPath));
    if (content && !isBinary(content)) contents.set(file.newPath, content.toString('utf8'));
  }
  for (const path of changes.untracked) {
    if (await isBehindLink(path)) {
      files.push(behindLink(newFile(path)));
      continue;
    }
    const parsed = await readUntracked(repoRoot, path, nextId);
    if (!parsed) continue;
    files.push(parsed.file);
    if (parsed.content !== undefined) contents.set(path, parsed.content);
  }
  return { files, contents };
}

async function readUntracked(repoRoot: string, path: string, nextId: () => string) {
  // Git lists another repository inside this one as a folder, and does not look inside it.
  if (path.endsWith('/')) {
    const folder = newFile(path.slice(0, -1));
    return { file: { file: withoutText(folder, 'submodule'), hunks: [] } satisfies ParsedFile };
  }
  const fullPath = join(repoRoot, path);
  const content = await readRegularFile(fullPath);
  if (content) {
    const file = parseUntrackedFile(path, content, nextId);
    return file.file.kind === 'binary' ? { file } : { file, content: content.toString('utf8') };
  }
  // Like Git, show where a link points instead of following it.
  const target = await ifExists(readlink(fullPath));
  if (target === undefined) return undefined;
  return { file: parseUntrackedFile(path, Buffer.from(target), nextId) };
}

function newFile(path: string): ChangedFile {
  return { oldPath: null, newPath: path, kind: 'added', status: { state: 'included' }, blocks: [] };
}

function behindLink(file: ChangedFile): ParsedFile {
  const status = { state: 'excluded', reason: 'behind a link' } as const;
  return { file: { ...file, status, blocks: [] }, hunks: [] };
}

/**
 * Git for Windows looks inside linked folders ("junctions") and lists what it finds as part of the
 * repository. Those files can be anywhere on the machine, or be ignored, so they must not be read.
 */
async function linkCheck(repoRoot: string): Promise<(path: string) => Promise<boolean>> {
  const root = await realpath(repoRoot);
  const results = new Map<string, Promise<boolean>>();
  const comparable = (path: string) =>
    process.platform === 'linux' ? path : path.normalize().toLowerCase();

  return (path) => {
    const folder = dirname(path);
    const known = results.get(folder);
    if (known) return known;
    const result = ifExists(realpath(join(repoRoot, folder))).then(
      (real) => real !== undefined && comparable(real) !== comparable(resolve(root, folder)),
    );
    results.set(folder, result);
    return result;
  };
}

async function readRegularFile(path: string): Promise<Buffer | undefined> {
  const info = await ifExists(lstat(path));
  return info?.isFile() ? ifExists(readFile(path)) : undefined;
}

/** Files can disappear between being listed and being read. The caller then reads the changes again. */
async function ifExists<T>(work: Promise<T>): Promise<T | undefined> {
  try {
    return await work;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EINVAL') return undefined;
    throw error;
  }
}

function createReview(
  { repoRoot, generatedFiles = DEFAULT_GENERATED_FILES }: ReviewOptions,
  { source, parsed, commits = [], ...rest }: ReviewParts,
): Review {
  const files = parsed.map(({ file }): ChangedFile => {
    if (file.status.state === 'excluded' || !matchesAny(filePath(file), generatedFiles))
      return file;
    return { ...file, status: { state: 'excluded', reason: 'generated' } };
  });
  const hashes = files.flatMap((file) => file.blocks.map((block) => block.hash));
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([source, hashes]))
    .digest('hex');
  return {
    changeSet: { source, repoRoot, files, commits, fingerprint },
    ...rest,
    hunks: new Map(parsed.map(({ file, hunks }) => [filePath(file), hunks])),
  };
}

/** Applies the developer's choice of files. Files without text always stay excluded. */
export function withExcludedFiles(review: Review, excludedPaths: ReadonlySet<string>): Review {
  const files = review.changeSet.files.map((file): ChangedFile => {
    const { status } = file;
    const canInclude =
      status.state === 'included' || ['generated', 'by developer'].includes(status.reason);
    if (!canInclude) return file;
    if (!excludedPaths.has(filePath(file))) return { ...file, status: { state: 'included' } };
    if (file.status.state === 'excluded') return file;
    return { ...file, status: { state: 'excluded', reason: 'by developer' } };
  });
  return { ...review, changeSet: { ...review.changeSet, files } };
}

export function includedFiles(changeSet: ChangeSet): ChangedFile[] {
  return changeSet.files.filter((file) => file.status.state === 'included');
}

export function countIncludedLines(changeSet: ChangeSet): number {
  return includedFiles(changeSet)
    .flatMap((file) => file.blocks)
    .reduce((total, block) => total + block.lines.length, 0);
}

async function refuseConflicts(git: RunGit, signal?: AbortSignal): Promise<void> {
  const output = splitList(await git(['ls-files', '--unmerged', '-z'], { signal }));
  const paths = [...new Set(output.map((entry) => entry.slice(entry.indexOf('\t') + 1)))];
  if (paths.length === 0) return;
  throw new WalkthroughError(
    `These files have unresolved merge conflicts: ${paths.join(', ')}`,
    'Resolve the conflicts, then start the walkthrough again.',
  );
}

async function headOrEmptyTree(git: RunGit, signal?: AbortSignal): Promise<string> {
  // There is no HEAD when the repository has no commits yet.
  return (await findCommit(git, 'HEAD', signal)) ?? emptyTree(git, signal);
}

async function emptyTree(git: RunGit, signal?: AbortSignal): Promise<string> {
  // Standard input is empty, so this is the empty tree, in whichever hash format the repository uses.
  const tree = await git(['hash-object', '-t', 'tree', '--stdin'], { signal });
  return tree.toString('utf8').trim();
}

function sameItems(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}
