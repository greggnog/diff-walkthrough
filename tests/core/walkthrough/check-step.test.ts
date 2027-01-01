import { expect, test } from 'vitest';
import type { FileAccess } from '../../../src/core/git/file-access.ts';
import { checkStep } from '../../../src/core/walkthrough/check-step.ts';
import { changeSet } from '../../fixtures/changes.ts';

const check = (lines: string[], quote: string) => {
  const files: FileAccess = {
    readLines: () => Promise.resolve(lines),
    search: () => Promise.resolve({ matches: [], more: false }),
  };
  const source = { kind: 'comment' as const, location: 'a.ts', quote };
  const step = { id: 's1', before: 'Old.', after: 'New.', doubleCheck: [] };
  const submitted = { ...step, why: { text: 'Reason.', source } };
  return checkStep(submitted, [{ blockId: 'C1' }], {
    changeSet,
    background: { prompts: [] },
    files,
  });
};

test.each([
  ['/** Runs the work', ' * once more **/', 'done();'],
  ['<!-- Runs the work', 'once more -->', 'done();'],
  ['// Runs the work  ', '// once more', 'done();'],
])('finds a quote across the lines of a comment: %s', async (...lines) => {
  expect(await check(lines, 'Runs the work once more done();')).toMatchObject({
    sourceCheck: 'found',
  });
});

test('is fast for lines that are made to be slow', async () => {
  const started = performance.now();
  for (const character of [' ', '*', '-', '/'])
    await check([`${character.repeat(200_000)}x`], 'not in this file');
  expect(performance.now() - started).toBeLessThan(1000);
});

test('says why a source was not used', async () => {
  expect(await check(['// Something else'], 'Runs the work once')).toMatchObject({
    content: { why: { source: { kind: 'inferred' } } },
    sourceCheck: 'quoteNotFound',
  });
  const source = { kind: 'pull request' as const, location: 'PR body', quote: 'Runs the work' };
  const step = { id: 's1', before: 'Old.', after: 'New.', doubleCheck: [] };
  const files = {
    readLines: () => Promise.resolve(undefined),
    search: () => Promise.resolve({ matches: [], more: false }),
  };
  const context = { changeSet, background: { prompts: [] }, files };
  const checkReason = (why: object) =>
    checkStep({ ...step, why: { text: 'Reason.', ...why } }, [{ blockId: 'C1' }], context);
  expect(await checkReason({ source })).toMatchObject({ sourceCheck: 'unknownLocation' });
  expect(await checkReason({})).toMatchObject({ sourceCheck: 'none' });
});

test('finds a quote in a pull request when its place is described differently', async () => {
  const pullRequest = { title: 'Retry uploads', description: 'The server drops connections.' };
  const files = {
    readLines: () => Promise.resolve(undefined),
    search: () => Promise.resolve({ matches: [], more: false }),
  };
  const checkQuote = (quote: string, useDescription = true) =>
    checkStep(
      {
        ...{ id: 's1', before: 'Old.', after: 'New.', doubleCheck: [] },
        why: {
          text: 'Reason.',
          source: { kind: 'pull request', location: 'PR description', quote },
        },
      },
      [{ blockId: 'C1' }],
      {
        changeSet: { ...changeSet, pullRequest: pullRequest as typeof changeSet.pullRequest },
        background: { prompts: [], useTitle: true, useDescription },
        files,
      },
    );
  const at = (location: string) => ({
    content: { why: { source: { location } } },
    sourceCheck: 'found',
  });
  expect(await checkQuote('The server drops connections')).toMatchObject(at('description'));
  expect(await checkQuote('Retry uploads')).toMatchObject(at('title'));
  // Text that the reviewer left out cannot be a source.
  expect(await checkQuote('The server drops connections', false)).toMatchObject({
    sourceCheck: 'quoteNotFound',
  });
});
