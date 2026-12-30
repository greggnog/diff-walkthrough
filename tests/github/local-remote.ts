import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';
import { git } from '../fixtures/sample-repo.ts';

/** Makes a repository on this machine behave like GitHub, which lets commits be fetched by their ID. */
export function asRemote(repo: string) {
  git(repo, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
  return { url: `file:///${repo.replaceAll('\\', '/').replace(/^\//, '')}`, protocol: 'file' };
}

export function temporaryFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), 'diff-walkthrough-downloads-'));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true, maxRetries: 10 }));
  return folder;
}

export const id = (repo: string, name: string) => git(repo, 'rev-parse', name).trim();
