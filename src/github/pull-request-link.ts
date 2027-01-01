import { WalkthroughError } from '../core/errors.ts';

export interface PullRequestLink {
  owner: string;
  repo: string;
  number: number;
}

const OWNER = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const REPO = /^(?!\.{1,2}$)[A-Za-z0-9._-]+$/;
const NUMBER = /^[1-9]\d{0,8}$/;
/** A pasted link that has lost its `https://` but still starts with a supported host. */
const HOSTLESS_LINK = /^(www\.)?github\.com\//i;

/** Reads a link to a pull request, or to a part of one. The rules are in contracts/github.md. */
export function parsePullRequestLink(text: string): PullRequestLink {
  const trimmed = text.trim();
  const url =
    URL.parse(trimmed) ?? (HOSTLESS_LINK.test(trimmed) ? URL.parse(`https://${trimmed}`) : null);
  if (!url || url.protocol !== 'https:' || url.username !== '' || url.password !== '') {
    throw notALink();
  }
  if (url.host !== 'github.com' && url.host !== 'www.github.com') {
    throw new WalkthroughError(
      `Pull requests on ${url.host} are not supported yet.`,
      'Use a link to a pull request on github.com.',
    );
  }
  const [, owner = '', repo = '', kind, number = ''] = url.pathname.split('/');
  if (kind !== 'pull' || !isRepository(owner, repo) || !NUMBER.test(number)) throw notALink();
  return { owner, repo, number: Number(number) };
}

/** Whether names are safe to use in an address. */
export function isRepository(owner: string, repo: string): boolean {
  return OWNER.test(owner) && REPO.test(repo);
}

export function pullRequestUrl({ owner, repo, number }: PullRequestLink): string {
  return `https://github.com/${owner}/${repo}/pull/${number}`;
}

function notALink(): WalkthroughError {
  return new WalkthroughError(
    'That is not a link to a pull request.',
    'Copy the address of a pull request, such as https://github.com/owner/repository/pull/123.',
  );
}
