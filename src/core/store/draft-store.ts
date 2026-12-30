import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { WalkthroughError } from '../errors.ts';
import {
  draftCommentSchema,
  isSamePullRequest,
  type DraftComment,
  type PullRequestId,
} from '../pull-request-review/model.ts';

export interface DraftList {
  /** Oldest edit first. */
  drafts: DraftComment[];
  /** How many files could not be read. They are kept, because they may contain a comment. */
  unreadable: number;
}

const FILE_NAME = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.json$/;

/**
 * Keeps comments that are not posted yet, one file for each, so that two windows do not overwrite each other's.
 * File names are random IDs. Names from GitHub are never used as file names.
 */
export class DraftStore {
  readonly #folder: string;

  constructor(folder: string) {
    this.#folder = folder;
  }

  add(draft: DraftComment): Promise<void> {
    return this.#change('saved', () => this.#write(draft));
  }

  /** Fails if the draft is gone, because another window may have posted it already. */
  update(draft: DraftComment): Promise<void> {
    return this.#change('saved', async () => {
      if (!(await exists(this.#path(draft.id)))) {
        throw new WalkthroughError(
          'This draft was deleted or posted in another window.',
          'Copy its text if you still need it, then write a new comment.',
        );
      }
      await this.#write(draft);
    });
  }

  delete(id: string): Promise<void> {
    return this.#change('deleted', () => rm(this.#path(id), { force: true }));
  }

  /** Also deletes damaged files. */
  deleteAll(): Promise<void> {
    return this.#change('deleted', () => rm(this.#folder, { recursive: true, force: true }));
  }

  /** The drafts of one pull request, or of all of them. */
  async list(pullRequest?: PullRequestId): Promise<DraftList> {
    const files = await Promise.all((await this.#names()).map((name) => this.#read(name)));
    const all = files.filter((draft) => draft !== 'gone');
    const drafts = all
      .filter((draft) => draft !== undefined)
      .filter((draft) => !pullRequest || isSamePullRequest(draft, pullRequest))
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
    return { drafts, unreadable: all.filter((draft) => draft === undefined).length };
  }

  async #read(name: string): Promise<DraftComment | 'gone' | undefined> {
    try {
      const draft = draftCommentSchema.parse(
        JSON.parse(await readFile(join(this.#folder, name), 'utf8')),
      );
      // Otherwise, editing or deleting it would affect another file.
      return `${draft.id}.json` === name ? draft : undefined;
    } catch (error) {
      // Another window deleted it after the folder was listed.
      return isMissing(error) ? 'gone' : undefined;
    }
  }

  async #names(): Promise<string[]> {
    try {
      return (await readdir(this.#folder)).filter((name) => FILE_NAME.test(name));
    } catch (error) {
      // The folder is created by the first draft.
      if (isMissing(error)) return [];
      throw new WalkthroughError(
        'Your drafts could not be read.',
        `Check that no other program is using ${this.#folder}, then open the walkthrough again.`,
        { cause: error },
      );
    }
  }

  async #write(draft: DraftComment): Promise<void> {
    const path = this.#path(draft.id);
    const text = JSON.stringify(draftCommentSchema.parse(draft));
    const temporary = `${path}.${randomUUID()}.tmp`;
    await mkdir(this.#folder, { recursive: true });
    try {
      // Replaces the old file only once the new one is whole, so an interruption cannot damage it.
      await writeFile(temporary, text, { mode: 0o600 });
      await rename(temporary, path);
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  async #change(what: 'saved' | 'deleted', work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error) {
      if (error instanceof WalkthroughError) throw error;
      const reason = (error as NodeJS.ErrnoException).code ?? 'unknown';
      throw new WalkthroughError(
        `The draft could not be ${what}.`,
        `Check that there is free space, and that no other program is using ${this.#folder} (${reason}).`,
        { cause: error },
      );
    }
  }

  #path(id: string): string {
    if (!FILE_NAME.test(`${id}.json`)) throw new Error('Invalid draft ID');
    return join(this.#folder, `${id}.json`);
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT';
