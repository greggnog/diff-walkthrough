import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { WalkthroughError } from '../errors.ts';

export interface GitRunOptions {
  signal?: AbortSignal | undefined;
  /** Exit codes that are not failures. Defaults to 0 only. */
  okCodes?: number[];
  /** Text to pass on standard input. */
  input?: string;
  /** Extra environment variables. Unlike arguments, other programs cannot list them. */
  env?: Record<string, string>;
  /** Stop Git and keep what it has printed so far once there is this much output. */
  stopAfterBytes?: number;
}

const IS_WINDOWS = process.platform === 'win32';

export type RunGit = (args: string[], options?: GitRunOptions) => Promise<Buffer>;

/**
 * Variables that would point Git at a different repository, change how it reads paths, or make it log what it
 * does, which can include secrets.
 */
const REMOVED_VARIABLES =
  /^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|NAMESPACE|PREFIX|EXTERNAL_DIFF|DIFF_OPTS|(GLOB|NOGLOB|ICASE)_PATHSPECS|TRACE.*|CURL_VERBOSE)$/i;

function gitEnvironment(): NodeJS.ProcessEnv {
  const kept = Object.entries(process.env).filter(([name]) => !REMOVED_VARIABLES.test(name));
  return {
    ...Object.fromEntries(kept),
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    GIT_LITERAL_PATHSPECS: '1',
    LC_ALL: 'C',
  };
}

/** Returns a function that runs Git in one folder. Arguments never pass through a shell. */
export function createGit(cwd: string, gitPath = 'git'): RunGit {
  return (args, { signal, okCodes = [0], input, env, stopAfterBytes } = {}) =>
    new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      const fullArgs = ['--no-pager', '-c', 'core.quotePath=false', '-c', 'core.fsmonitor=false'];
      const child = spawn(gitPath, [...fullArgs, ...args], {
        cwd,
        env: { ...gitEnvironment(), ...env },
        // Its own process group, so that its helpers can be stopped with it.
        detached: !IS_WINDOWS,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
      const cancel = () => void stopAll(child).then(() => reject(signal?.reason as Error));
      signal?.addEventListener('abort', cancel, { once: true });
      child.on('close', () => signal?.removeEventListener('abort', cancel));
      // Git can stop before it has read everything. Its exit code then says what went wrong.
      child.stdin.on('error', () => undefined);
      child.stdin.end(input ?? '');
      const output: Buffer[] = [];
      const errors: Buffer[] = [];
      let size = 0;
      let stopped = false;

      child.stdout.on('data', (chunk: Buffer) => {
        if (stopped) return;
        output.push(chunk);
        size += chunk.length;
        if (stopAfterBytes !== undefined && size >= stopAfterBytes) {
          stopped = true;
          child.kill();
        }
      });
      child.stderr.on('data', (chunk: Buffer) => errors.push(chunk));
      child.on('error', (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') {
          reject(
            new WalkthroughError(
              'Git could not be started.',
              'Check that Git is installed and that the repository folder still exists.',
              { cause: error },
            ),
          );
        } else {
          reject(
            new WalkthroughError(
              'Git could not be started.',
              `Check your Git installation. ${error.message}`,
              {
                cause: error,
              },
            ),
          );
        }
      });
      child.on('close', (code) => {
        // The cancellation says why it ended.
        if (signal?.aborted) return;
        if (stopped || (code !== null && okCodes.includes(code))) {
          resolve(Buffer.concat(output));
          return;
        }
        const detail = Buffer.concat(errors).toString('utf8').trim() || `Exit code ${code}`;
        reject(
          new WalkthroughError(
            `Git could not run "${args[0] ?? ''}".`,
            `Fix the problem that Git reported, then try again: ${detail}`,
          ),
        );
      });
    });
}

/**
 * Stops Git and the programs it started. Stopping only Git leaves its network helper running, and on Windows
 * even Git itself, because the `git` command there is a launcher. They then keep the folder open.
 */
async function stopAll(child: ChildProcess): Promise<void> {
  const { pid } = child;
  if (pid === undefined) return;
  if (IS_WINDOWS) {
    const taskkill = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'taskkill.exe');
    await new Promise<void>((resolve) => {
      execFile(taskkill, ['/pid', String(pid), '/t', '/f'], { windowsHide: true }, () => resolve());
    });
  } else {
    try {
      process.kill(-pid);
    } catch {
      // It has already ended.
    }
  }
  // Does nothing if that worked.
  child.kill();
}

/** Splits the output of Git commands that end every item with a NUL character. */
export function splitList(output: Buffer): string[] {
  return output
    .toString('utf8')
    .split('\0')
    .filter((item) => item !== '');
}
