import { expect, test } from 'vitest';
import { findMissingText, listDecisions } from '../../../src/core/pull-request-review/decisions.ts';

test('every decision can be chosen on the pull request of someone else', () => {
  expect(listDecisions(false)).toEqual([
    { decision: 'comment' },
    { decision: 'approve' },
    { decision: 'request changes' },
  ]);
});

test('only commenting is possible on your own, and it says why', () => {
  const [comment, ...others] = listDecisions(true);
  expect(comment).toEqual({ decision: 'comment' });
  for (const { blocked } of others) expect(blocked).toContain('your own pull request');
});

test.each([
  ['comment', '', 0, 'or comment on a line'],
  ['comment', ' \n', 0, 'or comment on a line'],
  ['comment', '', 1, undefined],
  ['comment', 'Text', 0, undefined],
  ['approve', '', 0, undefined],
  ['request changes', ' ', 2, 'what has to change'],
  ['request changes', 'Text', 0, undefined],
] as const)('%s with the text "%s" and %i drafts', (decision, body, drafts, missing) => {
  const result = findMissingText(decision, body, drafts);
  if (missing === undefined) expect(result).toBeUndefined();
  else expect(result).toContain(missing);
});
