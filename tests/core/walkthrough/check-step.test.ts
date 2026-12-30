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
    sourceRejected: false,
  });
});

test('is fast for lines that are made to be slow', async () => {
  const started = performance.now();
  for (const character of [' ', '*', '-', '/'])
    await check([`${character.repeat(200_000)}x`], 'not in this file');
  expect(performance.now() - started).toBeLessThan(1000);
});
