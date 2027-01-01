import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const GIT_SETTINGS = {
  'user.name': 'Sample Author',
  'user.email': 'sample@example.com',
  'commit.gpgsign': 'false',
  'core.autocrlf': 'false',
  'core.hooksPath': 'no-hooks',
  // Git's upkeep runs on after a commit, and its lock file can disappear while a test copies the repository.
  'gc.auto': '0',
  'maintenance.auto': 'false',
};

export function git(folder: string, ...args: string[]): string {
  const settings = Object.entries(GIT_SETTINGS).flatMap(([name, value]) => [
    '-c',
    `${name}=${value}`,
  ]);
  return execFileSync('git', [...settings, ...args], {
    cwd: folder,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export function write(folder: string, files: Record<string, string | Buffer>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), content);
  }
}

export function commitAll(folder: string, message: string): void {
  git(folder, 'add', '--all');
  git(folder, 'commit', '--quiet', '--message', message);
}

export function createEmptyRepo(prefix = 'diff-walkthrough-'): string {
  const folder = mkdtempSync(join(tmpdir(), prefix));
  git(folder, 'init', '--quiet', '--initial-branch=main');
  return folder;
}

/** Creates the sample repository described in quickstart.md. */
export function createSampleRepo(): string {
  const folder = createEmptyRepo('diff-walkthrough-sample-');
  write(folder, {
    '.gitignore': '.env\nnode_modules/\n',
    'README.md': '# Uploads\n\nUploads a list of files, one at a time.\n',
    'package-lock.json': '{\n  "lockfileVersion": 3\n}\n',
    'src/upload.ts': `import { send } from './send';

export async function uploadAll(files: string[]): Promise<void> {
  for (const file of files) {
    await send(file);
  }
}
`,
    'src/send.ts': `export async function send(file: string): Promise<void> {
  await fetch('https://example.com/upload', { method: 'POST', body: file });
}

export function describe(file: string): string {
  return 'Uploading ' + file;
}
`,
  });
  commitAll(folder, 'Add uploads');

  git(folder, 'switch', '--quiet', '--create', 'feature');
  write(folder, {
    'src/limit.ts': 'export const MAX_FILES = 100;\n',
    'README.md': '# Uploads\n\nUploads up to 100 files, one at a time.\n',
  });
  commitAll(folder, 'Limit uploads to 100 files\n\nThe server rejects larger batches.');
  git(folder, 'switch', '--quiet', 'main');
  write(folder, { 'CHANGELOG.md': '# Changes\n\n- First version\n' });
  commitAll(folder, 'Start a change log');

  write(folder, {
    '.env': 'UPLOAD_TOKEN=not-a-real-token\n',
    'package-lock.json': '{\n  "lockfileVersion": 3,\n  "requires": true\n}\n',
    'src/retry.ts': `/** Runs work again when it fails, because the upload server often drops connections. */
export async function withRetry<T>(work: () => Promise<T>, attempts: number): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      if (attempt >= attempts) throw error;
    }
  }
}
`,
    'src/upload.ts': `import { withRetry } from './retry';
import { send } from './send';

export async function uploadAll(files: string[]): Promise<void> {
  for (const file of files) {
    await withRetry(() => send(file), 3);
  }
}
`,
    'src/send.ts': `export async function send(file: string): Promise<void> {
  await fetch('https://example.com/upload', { method: 'POST', body: file });
}
`,
  });
  return folder;
}

export function removeRepo(folder: string): void {
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(createSampleRepo());
}
