import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { WalkthroughError } from '../core/errors.ts';
import { createGit, type RunGit } from '../core/git/run-git.ts';
import type { GitHubSession } from './client.ts';
import { GitHubError, noAccess } from './errors.ts';
import type { PullRequestLink } from './pull-request-link.ts';

export interface DownloadOptions {
  /** Where downloads are kept. Created if it does not exist. */
  folder: string;
  link: PullRequestLink;
  /** Full IDs. Nothing else is downloaded. */
  commits: string[];
  session: GitHubSession | undefined;
  gitPath?: string | undefined;
  signal?: AbortSignal | undefined;
  /** Tests use a local repository instead of GitHub. */
  remote?: { url: string; protocol: string };
}

export interface Download {
  repoRoot: string;
  git: RunGit;
  delete: () => Promise<void>;
}

const PREFIX = 'pull-request-';
const DOWNLOAD_NAME = /^pull-request-[A-Za-z0-9]{6}$/;
const OWNER_FILE = 'diff-walkthrough-process';
const A_DAY = 24 * 60 * 60 * 1000;

/** Fetches commits without their history into a new repository. Nothing in it is checked out or run. */
export async function downloadCommits(options: DownloadOptions): Promise<Download> {
  const { folder, link, session, gitPath, signal } = options;
  const remote = options.remote ?? {
    url: `https://github.com/${link.owner}/${link.repo}.git`,
    protocol: 'https',
  };
  await mkdir(folder, { recursive: true });
  const repoRoot = await mkdtemp(join(folder, PREFIX));
  const git = createGit(repoRoot, gitPath);
  const deleteDownload = () => remove(repoRoot);
  try {
    await writeFile(join(repoRoot, OWNER_FILE), String(process.pid));
    await requireVersion(git, signal);
    // Without the template, because it can contain the developer's own hooks.
    await git(['init', '--quiet', '--bare', '--template=', '.'], { signal });
    const args = ['--quiet', '--depth=1', '--no-tags', '--no-write-fetch-head'];
    await git(
      ['fetch', ...args, '--no-recurse-submodules', remote.url, ...new Set(options.commits)],
      { signal, env: fetchSettings(remote, session) },
    ).catch((error: unknown) => {
      throw describeFailure(error, session);
    });
    return { repoRoot, git, delete: deleteDownload };
  } catch (error) {
    // The original failure matters more. What cannot be deleted now is removed as a leftover later.
    await deleteDownload().catch(() => undefined);
    signal?.throwIfAborted();
    throw error;
  }
}

/** Deletes downloads that were left behind by a crash. */
export async function removeLeftovers(folder: string, now = Date.now()): Promise<void> {
  const names = await readdir(folder).catch(() => []);
  for (const name of names.filter((entry) => DOWNLOAD_NAME.test(entry))) {
    const path = join(folder, name);
    const info = await stat(path).catch(() => undefined);
    if (!info?.isDirectory() || now - info.mtimeMs < A_DAY || (await isInUse(path))) continue;
    // Another window may be deleting it as well.
    await remove(path).catch(() => undefined);
  }
}

/** A panel can stay open for days, so its age is not enough. */
async function isInUse(path: string): Promise<boolean> {
  const id = Number(await readFile(join(path, OWNER_FILE), 'utf8').catch(() => ''));
  if (!Number.isInteger(id) || id <= 0) return false;
  try {
    // Signal 0 only asks whether the process exists.
    process.kill(id, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Git can still be closing its files when it has just been stopped, so Windows may need a few attempts. */
function remove(path: string): Promise<void> {
  return rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}

/**
 * Settings for one fetch. They go through the environment, because arguments are visible to other programs. The
 * developer's own settings still apply otherwise, because they may be needed for a proxy or certificate.
 */
function fetchSettings(
  { url, protocol }: { url: string; protocol: string },
  session: GitHubSession | undefined,
): Record<string, string> {
  const settings: [string, string][] = [
    ['credential.helper', ''],
    ['core.askPass', ''],
    ['http.followRedirects', 'false'],
    ['protocol.allow', 'never'],
    [`protocol.${protocol}.allow`, 'always'],
    // Many developers have a setting that turns GitHub's addresses into SSH ones. The longest match wins.
    [`url.${url}.insteadOf`, url],
    ['gc.auto', '0'],
    ['maintenance.auto', 'false'],
    // Give up if almost nothing arrives for a minute.
    ['http.lowSpeedLimit', '100'],
    ['http.lowSpeedTime', '60'],
  ];
  if (session) {
    const login = Buffer.from(`x-access-token:${session.token}`).toString('base64');
    settings.push(['http.https://github.com/.extraHeader', `Authorization: Basic ${login}`]);
  }
  return {
    GIT_ASKPASS: '',
    SSH_ASKPASS: '',
    GIT_CONFIG_COUNT: String(settings.length),
    ...Object.fromEntries(
      settings.flatMap(([key, value], index) => [
        [`GIT_CONFIG_KEY_${index}`, key],
        [`GIT_CONFIG_VALUE_${index}`, value],
      ]),
    ),
  };
}

/** Older versions ignore settings from the environment, including the one for signing in. */
async function requireVersion(git: RunGit, signal?: AbortSignal): Promise<void> {
  const text = (await git(['--version'], { signal })).toString('utf8').trim();
  if (isSupportedVersion(text)) return;
  throw new WalkthroughError(
    `Pull requests need Git 2.31 or later, and this is "${text}".`,
    'Update Git, then try again.',
  );
}

export function isSupportedVersion(text: string): boolean {
  const [, major = '0', minor = '0'] = /(\d+)\.(\d+)/.exec(text) ?? [];
  return Number(major) > 2 || (Number(major) === 2 && Number(minor) >= 31);
}

function describeFailure(error: unknown, session: GitHubSession | undefined): unknown {
  if (!(error instanceof WalkthroughError)) return error;
  const detail = error.whatToDo;
  if (
    /returned error: 40[134]|not found|Authentication failed|could not read Username/i.test(detail)
  ) {
    return noAccess(session?.account);
  }
  if (
    /could not resolve|failed to connect|couldn't connect|timed out|too slow|proxy|SSL|certificate|connection was/i.test(
      detail,
    )
  ) {
    return new GitHubError(
      'git connection',
      'Git could not connect to GitHub to download the code.',
      `If your network uses a proxy, Git needs its own setting for it, called "http.proxy". ${detail}`,
      { cause: error },
    );
  }
  return error;
}
