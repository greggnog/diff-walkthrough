import { WalkthroughError } from '../errors.ts';
import { splitList, type RunGit } from './run-git.ts';

/** The object IDs of a commit's files by path. Regular files only: links and submodules are not followed. */
export async function listTree(git: RunGit, tree: string, signal?: AbortSignal) {
  const files = new Map<string, string>();
  for (const entry of splitList(await git(['ls-tree', '-r', '-z', tree], { signal }))) {
    const tab = entry.indexOf('\t');
    const [mode = '', , objectId = ''] = entry.slice(0, tab).split(' ');
    if (mode.startsWith('100')) files.set(entry.slice(tab + 1), objectId);
  }
  return files;
}

/** Reads many files with one Git process, because starting one for each file is slow on Windows. */
export async function readBlobs(
  git: RunGit,
  objectIds: string[],
  signal?: AbortSignal,
): Promise<Map<string, Buffer>> {
  const blobs = new Map<string, Buffer>();
  const ids = [...new Set(objectIds)];
  if (ids.length === 0) return blobs;
  const output = await git(['cat-file', '--batch'], { signal, input: `${ids.join('\n')}\n` });
  let at = 0;
  for (const id of ids) {
    const end = output.indexOf('\n', at);
    const [, type, size] = output.toString('utf8', at, end).split(' ');
    if (end === -1 || type !== 'blob') throw new Error(`Git did not return the file ${id}`);
    const start = end + 1;
    at = start + Number(size);
    blobs.set(id, output.subarray(start, at));
    at += 1;
  }
  return blobs;
}

/** Finds the full ID of a commit from a branch, tag, or shortened ID. */
export async function findCommit(
  git: RunGit,
  name: string,
  signal?: AbortSignal,
): Promise<string | undefined> {
  // Git would read this as an option.
  if (name === '' || name.startsWith('-')) return undefined;
  const output = await git(['rev-parse', '--verify', '--quiet', `${name}^{commit}`], {
    signal,
    okCodes: [0, 1, 128],
  });
  // A range such as "main..feature" gives several IDs.
  const id = output.toString('utf8').trim();
  return /^[0-9a-f]+$/.test(id) ? id : undefined;
}

export async function requireCommit(
  git: RunGit,
  name: string,
  signal?: AbortSignal,
): Promise<string> {
  const id = await findCommit(git, name, signal);
  if (id !== undefined) return id;
  throw new WalkthroughError(
    `"${name}" was not found in this repository.`,
    'Check the name. If it is on a remote, run "git fetch" first.',
  );
}
