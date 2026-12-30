import { execFile } from 'node:child_process';
import { access, constants } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';

/** Finds the developer's own Claude Code on the PATH, or where its installer puts it. */
export async function findClaude(): Promise<string | undefined> {
  const name = process.platform === 'win32' ? 'claude.exe' : 'claude';
  // Relative entries are skipped, because they could lead to a program inside the repository.
  const folders = (process.env['PATH'] ?? '')
    .split(delimiter)
    .filter((folder) => isAbsolute(folder));
  for (const folder of [...folders, join(homedir(), '.local', 'bin')]) {
    const path = join(folder, name);
    try {
      await access(path, constants.X_OK);
      return path;
    } catch {
      // Not in this folder.
    }
  }
  return undefined;
}

/** Returns a version such as `2.1.358`, or undefined if the program does not report one. */
export async function readClaudeVersion(path: string): Promise<string | undefined> {
  try {
    const { stdout } = await promisify(execFile)(path, ['--version'], {
      timeout: 20_000,
      windowsHide: true,
    });
    return /^\d+\.\d+\.\d+/.exec(stdout.trim())?.[0];
  } catch {
    return undefined;
  }
}

export function isOlder(version: string, minimum: string): boolean {
  return version.localeCompare(minimum, 'en', { numeric: true }) < 0;
}
