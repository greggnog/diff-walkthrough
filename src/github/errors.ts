import { WalkthroughError } from '../core/errors.ts';

/** What kind of failure it was, for callers that can do something about it. */
export type GitHubFailure =
  | 'access'
  | 'single sign-on'
  | 'sign-in'
  | 'limit'
  | 'connection'
  | 'git connection'
  /** GitHub did not accept a review, and posted nothing. */
  | 'refused'
  /** It is not known whether a review was posted. */
  | 'unclear'
  | 'unexpected answer';

export class GitHubError extends WalkthroughError {
  readonly failure: GitHubFailure;
  /** A page on github.com where the developer can solve it. */
  readonly link: string | undefined;

  constructor(
    failure: GitHubFailure,
    message: string,
    whatToDo: string,
    { link, ...options }: ErrorOptions & { link?: string | undefined } = {},
  ) {
    super(message, whatToDo, options);
    this.name = 'GitHubError';
    this.failure = failure;
    this.link = link;
  }
}

export function noAccess(account?: string): GitHubError {
  const who = account === undefined ? 'It may be private' : `${account} may not have access to it`;
  return new GitHubError(
    'access',
    `GitHub could not find this pull request. ${who}, or it may not exist.`,
    'Check the link and your account. If it belongs to an organization, the organization may need to allow access for VS Code.',
  );
}
