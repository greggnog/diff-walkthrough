import { readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import type { Review } from './change-set.ts';
import { listTree } from './objects.ts';
import { isBinary, splitLines } from './parse-diff.ts';
import { splitList, type RunGit } from './run-git.ts';

export type Version = 'before' | 'after';

export interface Match {
  path: string;
  line: number;
  text: string;
}

/** Reads code for the agent, within the limits in contracts/agent-tools.md. */
export interface FileAccess {
  /** The lines of a text file, or undefined if it is not available for any reason. */
  readLines(path: string, version: Version, signal?: AbortSignal): Promise<string[] | undefined>;
  /** Finds exact text in the `after` version, up to a number of matches. */
  search(
    text: string,
    pathPrefix: string,
    limit: number,
    signal?: AbortSignal,
  ): Promise<{ matches: Match[]; more: boolean }>;
}

const SEARCH_OUTPUT_LIMIT = 20_000_000;

export async function createFileAccess(
  git: RunGit,
  review: Review,
  signal?: AbortSignal,
): Promise<FileAccess> {
  const { repoRoot, files } = review.changeSet;
  const { headCommit } = review;
  const [beforeFiles, committedFiles, root] = await Promise.all([
    listTree(git, review.baseTree, signal),
    headCommit === undefined ? undefined : listTree(git, headCommit, signal),
    realpath(repoRoot),
  ]);
  const afterFiles = new Set(
    committedFiles?.keys() ??
      splitList(
        await git(['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { signal }),
      ),
  );

  const excluded = new Set(
    files
      .filter((file) => file.status.state === 'excluded')
      .flatMap((file) => [file.oldPath, file.newPath])
      .filter((path) => path !== null),
  );

  async function readObject(objectId: string | undefined, readSignal?: AbortSignal) {
    return objectId ? git(['cat-file', 'blob', objectId], { signal: readSignal }) : undefined;
  }

  async function readAfter(path: string, readSignal?: AbortSignal): Promise<Buffer | undefined> {
    // First, because the file may have been deleted since.
    const kept = review.contents.get(path);
    if (kept !== undefined) return Buffer.from(kept);
    if (!afterFiles.has(path)) return undefined;
    if (committedFiles) return readObject(committedFiles.get(path), readSignal);
    try {
      const real = await realpath(join(repoRoot, path));
      // A link in the repository may lead outside it, or to a file that is ignored or excluded.
      const target = relative(root, real);
      if (target.startsWith('..') || isAbsolute(target)) return undefined;
      const targetPath = target.split(sep).join('/');
      if (!afterFiles.has(targetPath) || excluded.has(targetPath)) return undefined;
      return (await stat(real)).isFile() ? await readFile(real) : undefined;
    } catch {
      // Any failure to read has the same answer, so that it does not reveal whether the file exists.
      return undefined;
    }
  }

  async function readLines(path: string, version: Version, readSignal?: AbortSignal) {
    const cleanPath = normalize(path);
    if (excluded.has(cleanPath)) return undefined;
    const content = await (version === 'before'
      ? readObject(beforeFiles.get(cleanPath), readSignal)
      : readAfter(cleanPath, readSignal));
    return content && !isBinary(content) ? splitLines(content.toString('utf8')) : undefined;
  }

  async function search(
    text: string,
    pathPrefix: string,
    limit: number,
    searchSignal?: AbortSignal,
  ) {
    const folder = normalize(pathPrefix).replace(/\/+$/, '');
    const inFolder = (path: string) =>
      folder === '' || path === folder || path.startsWith(`${folder}/`);
    const matches: Match[] = [];

    // Changed files are searched as they were when the review started.
    for (const [path, content] of review.contents) {
      if (excluded.has(path) || !inFolder(path)) continue;
      splitLines(content).forEach((line, index) => {
        if (line.includes(text)) matches.push({ path, line: index + 1, text: line });
      });
    }

    // Without a matching file there is nothing to search, and Git refuses folders outside the repository.
    if (![...afterFiles].some(inFolder)) return { matches: [], more: false };
    const args = ['grep', '--no-recurse-submodules', '--no-textconv', '--no-color', '--no-column'];
    args.push('--full-name', '-I', '-n', '-z', '-F', '-e', text, headCommit ?? '--untracked');
    // Git puts the commit in front of each path when it searches one.
    const prefix = headCommit === undefined ? '' : `${headCommit}:`;
    const output = await git(folder === '' ? args : [...args, '--', folder], {
      signal: searchSignal,
      okCodes: [0, 1],
      stopAfterBytes: SEARCH_OUTPUT_LIMIT,
    });
    for (const entry of output.toString('utf8').split('\n')) {
      if (matches.length > limit) break;
      const [name, line, ...rest] = entry.split('\0');
      if (name === undefined || line === undefined || rest.length === 0) continue;
      const path = name.slice(prefix.length);
      if (!afterFiles.has(path) || excluded.has(path) || review.contents.has(path)) continue;
      matches.push({ path, line: Number(line), text: rest.join('\0').replace(/\r$/, '') });
    }
    return { matches: matches.slice(0, limit), more: matches.length > limit };
  }

  return { readLines, search };
}

/** Tidies a path from the agent. It is only used if it then matches one of Git's own paths exactly. */
function normalize(path: string): string {
  return path
    .trim()
    .replaceAll('\\', '/')
    .replace(/^(\.\/)+/, '');
}
