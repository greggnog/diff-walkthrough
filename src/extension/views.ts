import { GitHubError } from '../github/errors.ts';
import type { WalkthroughError } from '../core/errors.ts';
import type { CommentLocation, DraftComment } from '../core/pull-request-review/model.ts';
import type { DraftView, Problem } from './messages.ts';

/** A draft with its lines in the version being reviewed, if they are known. */
export interface PlacedDraft {
  draft: DraftComment;
  location?: CommentLocation;
}

export function toDraftView({ draft, location }: PlacedDraft): DraftView {
  const { id, location: original, lineText, body } = draft;
  return { id, ...(location && { location }), original, lineText, body };
}

export function toProblem(error: WalkthroughError): Problem {
  const { message, whatToDo } = error;
  const solution = error instanceof GitHubError ? solutionOf(error) : undefined;
  return { message, whatToDo, ...(solution && { solution }) };
}

function solutionOf({ failure, link }: GitHubError): Problem['solution'] {
  if (failure === 'sign-in') return { kind: 'sign in' };
  if (failure === 'single sign-on' && link !== undefined) return { kind: 'approve', url: link };
  return undefined;
}
