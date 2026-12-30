import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, onTestFinished } from 'vitest';
import { createEmptyRepo, createSampleRepo, removeRepo } from '../../scripts/fixture.ts';

export { commitAll, git, write } from '../../scripts/fixture.ts';

let template: string | undefined;
afterAll(() => {
  if (template !== undefined) removeRepo(template);
});

/**
 * Each repository is removed when the test that created it ends. They are copies of one repository for each
 * test file, because running Git many times is slow on Windows.
 */
export function sampleRepo(): string {
  template ??= createSampleRepo();
  const folder = mkdtempSync(join(tmpdir(), 'diff-walkthrough-copy-'));
  cpSync(template, folder, { recursive: true, preserveTimestamps: true });
  return removeAfterTest(folder);
}

export function emptyRepo(): string {
  return removeAfterTest(createEmptyRepo());
}

function removeAfterTest(folder: string): string {
  onTestFinished(() => removeRepo(folder));
  return folder;
}
