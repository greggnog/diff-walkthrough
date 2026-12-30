import type { ReviewSubmission } from './model.ts';

export type Decision = ReviewSubmission['decision'];

export interface DecisionOption {
  decision: Decision;
  /** Why it cannot be chosen. Missing if it can. */
  blocked?: string;
}

/**
 * All decisions, in GitHub's order. GitHub accepts each of them whatever the state of the pull request, even after it
 * was merged (research.md R11). It only refuses to let people judge their own.
 */
export function listDecisions(isOwn: boolean): DecisionOption[] {
  return [
    { decision: 'comment' },
    {
      decision: 'approve',
      ...(isOwn && { blocked: 'GitHub does not let you approve your own pull request.' }),
    },
    {
      decision: 'request changes',
      ...(isOwn && {
        blocked: 'GitHub does not let you request changes on your own pull request.',
      }),
    },
  ];
}

/** What still has to be written for a decision, or undefined if nothing. */
export function findMissingText(
  decision: Decision,
  body: string,
  draftCount: number,
): string | undefined {
  if (body.trim() !== '') return undefined;
  if (decision === 'request changes') {
    return 'Write an overall comment that says what has to change.';
  }
  if (decision === 'comment' && draftCount === 0) {
    return 'Write an overall comment, or comment on a line.';
  }
  return undefined;
}
