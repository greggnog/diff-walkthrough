import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { WalkthroughError } from '../errors.ts';
import {
  reviewSubmissionSchema,
  type PullRequestId,
  type ReviewSubmission,
} from '../pull-request-review/model.ts';

/**
 * Remembers a review from just before it is sent until its result is known, one file for each pull request. While
 * there is one, no window can submit another review of that pull request.
 */
export class SubmissionStore {
  readonly #folder: string;

  constructor(folder: string) {
    this.#folder = folder;
  }

  /** Returns false if there already is one, for example from another window. */
  async add(submission: ReviewSubmission): Promise<boolean> {
    const path = this.#path(submission);
    const text = JSON.stringify(reviewSubmissionSchema.parse(submission));
    try {
      await mkdir(this.#folder, { recursive: true });
      // Flushed, so that it is complete on disk before anything is sent.
      await writeFile(path, text, { flag: 'wx', mode: 0o600, flush: true });
      return true;
    } catch (error) {
      if (codeOf(error) === 'EEXIST') return false;
      throw this.#failure(error);
    }
  }

  /** `damaged` means that writing it was interrupted, and so nothing was sent. */
  async get(pullRequest: PullRequestId): Promise<ReviewSubmission | 'damaged' | undefined> {
    let text: string;
    try {
      text = await readFile(this.#path(pullRequest), 'utf8');
    } catch (error) {
      if (codeOf(error) === 'ENOENT') return undefined;
      throw this.#failure(error);
    }
    try {
      return reviewSubmissionSchema.parse(JSON.parse(text));
    } catch {
      return 'damaged';
    }
  }

  async delete(pullRequest: PullRequestId): Promise<void> {
    try {
      await rm(this.#path(pullRequest), { force: true });
    } catch (error) {
      throw this.#failure(error);
    }
  }

  async deleteAll(): Promise<void> {
    try {
      await rm(this.#folder, { recursive: true, force: true });
    } catch (error) {
      throw this.#failure(error);
    }
  }

  /** Names from GitHub are never used as file names. */
  #path({ owner, repo, number }: PullRequestId): string {
    const key = `${owner}/${repo}#${number}`.toLowerCase();
    return join(this.#folder, `${createHash('sha256').update(key).digest('hex')}.json`);
  }

  #failure(cause: unknown): WalkthroughError {
    return new WalkthroughError(
      'The record of your review could not be read or saved.',
      `Check that there is free space, and that no other program is using ${this.#folder} (${codeOf(cause) ?? 'unknown'}).`,
      { cause },
    );
  }
}

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException).code;
