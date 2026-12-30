import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { WalkthroughError } from '../errors.ts';
import { includedFiles, type Review } from '../git/change-set.ts';
import type { DiffHunk } from '../git/parse-diff.ts';
import {
  changeSetSchema,
  filePath,
  FORMAT_VERSION,
  walkthroughSchema,
  type ChangeBlock,
  type ChangeSet,
  type Walkthrough,
} from '../walkthrough/model.ts';

// The decisions are explained in specs/001-change-walkthrough/research.md (R10).

/** A walkthrough with the code it explains, so it can be shown even after the code has changed. */
export interface SavedWalkthrough {
  walkthrough: Walkthrough;
  review: Review;
}

/** What a list needs to show. */
export interface SavedSummary extends Pick<
  ChangeSet,
  'source' | 'commits' | 'repoRoot' | 'pullRequest'
> {
  id: string;
  createdAt: string;
  agent: string;
  steps: number;
  visited: number;
}

export interface SavedList {
  /** Newest first. */
  walkthroughs: SavedSummary[];
  /** How many files are damaged, or come from a newer version. */
  unreadable: number;
}

const FILE_NAME = /^([0-9a-f-]{36})\.json$/;

// Git receives these IDs as arguments, so nothing else is accepted from a file.
const objectId = z.string().regex(/^[0-9a-f]{40,64}$/);

const savedRowSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('context'),
    oldLine: z.int().positive(),
    newLine: z.int().positive(),
    text: z.string(),
  }),
  z.object({ type: z.literal('change'), blockId: z.string(), position: z.int().positive() }),
]);

const savedFileSchema = z
  .object({
    walkthrough: walkthroughSchema.extend({
      state: z.literal('complete'),
      changeSet: changeSetSchema,
    }),
    code: z.object({
      baseTree: objectId,
      headCommit: objectId.optional(),
      hunks: z.array(
        z.object({
          path: z.string(),
          hunks: z.array(z.object({ header: z.string(), rows: z.array(savedRowSchema) })),
        }),
      ),
      contents: z.array(z.object({ path: z.string(), text: z.string() })),
      /** Only for pull requests, because their download is deleted. */
      before: z.array(z.object({ path: z.string(), text: z.string() })).optional(),
    }),
  })
  .refine(({ walkthrough, code }) => {
    const blocks = blocksById(walkthrough.changeSet);
    const refs = walkthrough.steps.flatMap((step) => step.refs);
    const rows = code.hunks.flatMap(({ hunks }) => hunks.flatMap((hunk) => hunk.rows));
    return (
      refs.every((ref) => blocks.has(ref.blockId)) &&
      rows.every(
        (row) =>
          row.type === 'context' || row.position <= (blocks.get(row.blockId)?.lines.length ?? 0),
      )
    );
  }, 'It refers to code that it does not contain');
type SavedFile = z.infer<typeof savedFileSchema>;

const versionSchema = z.object({ walkthrough: z.object({ formatVersion: z.int() }) });

/** Keeps complete walkthroughs in a folder on this computer, one file for each. */
export class WalkthroughStore {
  readonly #folder: string;
  /** Changes run one after the other, so that a late save cannot bring back a deleted walkthrough. */
  #lastChange: Promise<unknown> = Promise.resolve();

  constructor(folder: string) {
    this.#folder = folder;
  }

  /** Saves a complete walkthrough for the first time. */
  save(saved: SavedWalkthrough): Promise<void> {
    return this.#change(() => this.#write(saved));
  }

  /** Saves progress. Does nothing if the walkthrough has been deleted. */
  update(saved: SavedWalkthrough): Promise<void> {
    return this.#change(async () => {
      if (await exists(this.#path(saved.walkthrough.id))) await this.#write(saved);
    });
  }

  async load(id: string): Promise<SavedWalkthrough> {
    let text: string;
    try {
      text = await readFile(this.#path(id), 'utf8');
    } catch (error) {
      throw new WalkthroughError(
        'This walkthrough could not be opened.',
        'It may have been deleted. Create a new one instead.',
        { cause: error },
      );
    }
    return fromFile(parse(text));
  }

  has(id: string): Promise<boolean> {
    return exists(this.#path(id));
  }

  async list(): Promise<SavedList> {
    const walkthroughs: SavedSummary[] = [];
    let unreadable = 0;
    // One at a time, because the files contain code and can be large.
    for (const id of await this.#ids()) {
      try {
        walkthroughs.push(summarize(parse(await readFile(this.#path(id), 'utf8')).walkthrough));
      } catch {
        unreadable++;
      }
    }
    walkthroughs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { walkthroughs, unreadable };
  }

  delete(id: string): Promise<void> {
    return this.#change(async () => {
      await rm(this.#path(id), { force: true });
      await rm(this.#temporaryPath(id), { force: true });
    }, 'deleted');
  }

  /** Also deletes damaged files, and what an interrupted save left behind. */
  deleteAll(): Promise<void> {
    return this.#change(() => rm(this.#folder, { recursive: true, force: true }), 'deleted');
  }

  async #ids(): Promise<string[]> {
    try {
      const names = await readdir(this.#folder);
      return names.map((name) => FILE_NAME.exec(name)?.[1]).filter((id) => id !== undefined);
    } catch (error) {
      // The folder is created by the first save.
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }

  async #write(saved: SavedWalkthrough): Promise<void> {
    const { id } = saved.walkthrough;
    const text = JSON.stringify(toFile(saved));
    await mkdir(this.#folder, { recursive: true });
    // Replaces the old file only once the new one is whole, so an interruption cannot damage it.
    await writeFile(this.#temporaryPath(id), text, { mode: 0o600 });
    await rename(this.#temporaryPath(id), this.#path(id));
  }

  #change(work: () => Promise<void>, what: 'saved' | 'deleted' = 'saved'): Promise<void> {
    const change = this.#lastChange.then(work).catch((error: unknown) => {
      if (error instanceof WalkthroughError) throw error;
      const reason = (error as NodeJS.ErrnoException).code ?? 'unknown';
      throw new WalkthroughError(
        `The walkthrough could not be ${what}.`,
        `Check that there is free space, and that no other program is using ${this.#folder} (${reason}).`,
        { cause: error },
      );
    });
    this.#lastChange = change.catch(() => undefined);
    return change;
  }

  #path(id: string): string {
    if (!FILE_NAME.test(`${id}.json`)) throw new Error('Invalid walkthrough ID');
    return join(this.#folder, `${id}.json`);
  }

  #temporaryPath(id: string): string {
    return `${this.#path(id)}.tmp`;
  }
}

function parse(text: string): SavedFile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    data = undefined;
  }
  const version = versionSchema.safeParse(data).data?.walkthrough.formatVersion;
  if (version !== undefined && version > FORMAT_VERSION) {
    throw new WalkthroughError(
      'This walkthrough was saved by a newer version of Diff Walkthrough.',
      'Update the extension to open it.',
    );
  }
  const file = savedFileSchema.safeParse(data);
  if (file.success) return file.data;
  throw new WalkthroughError(
    'This saved walkthrough is damaged and cannot be opened.',
    'Create a new one instead.',
  );
}

function toFile({ walkthrough, review }: SavedWalkthrough): SavedFile {
  if (walkthrough.state !== 'complete') throw new Error('Only complete walkthroughs are saved');
  // The reviewer still has to be able to read and comment on every file of a pull request, and its code is on
  // GitHub anyway. The agent never received the files that were left out.
  const isPullRequest = review.changeSet.source.kind === 'pullRequest';
  const changeSet = isPullRequest ? review.changeSet : withoutExcludedCode(review.changeSet);
  const paths = (isPullRequest ? changeSet.files : includedFiles(changeSet)).map(filePath);
  return {
    walkthrough: { ...walkthrough, state: 'complete', changeSet },
    code: {
      baseTree: review.baseTree,
      ...(review.headCommit !== undefined && { headCommit: review.headCommit }),
      hunks: paths.map((path) => ({
        path,
        hunks: (review.hunks.get(path) ?? []).map(({ header, rows }) => ({
          header,
          rows: rows.map((row) =>
            row.type === 'context'
              ? row
              : { type: row.type, blockId: row.block.id, position: row.position },
          ),
        })),
      })),
      contents: paths.flatMap((path) => {
        const text = review.contents.get(path);
        return text === undefined ? [] : [{ path, text }];
      }),
      ...(review.before && {
        before: [...review.before].map(([path, text]) => ({ path, text })),
      }),
    },
  };
}

/** Developers leave files out because they are private, so only the number of changed lines is kept. */
function withoutExcludedCode(changeSet: ChangeSet): ChangeSet {
  const files = changeSet.files.map((file) => {
    if (file.status.state === 'included') return file;
    const blocks = file.blocks.map((block) => ({
      ...block,
      hash: '',
      lines: block.lines.map((line) => ({ ...line, text: '' })),
    }));
    return { ...file, blocks };
  });
  return { ...changeSet, files };
}

function fromFile({ walkthrough, code }: SavedFile): SavedWalkthrough {
  const { changeSet } = walkthrough;
  const blocks = blocksById(changeSet);
  const hunks = code.hunks.map(({ path, hunks: saved }): [string, DiffHunk[]] => [
    path,
    saved.map(({ header, rows }) => ({
      header,
      rows: rows.map((row) =>
        row.type === 'context'
          ? row
          : { type: row.type, block: blocks.get(row.blockId)!, position: row.position },
      ),
    })),
  ]);
  return {
    walkthrough,
    review: {
      changeSet,
      baseTree: code.baseTree,
      ...(code.headCommit !== undefined && { headCommit: code.headCommit }),
      hunks: new Map(hunks),
      contents: new Map(code.contents.map(({ path, text }) => [path, text])),
      ...(code.before && { before: new Map(code.before.map(({ path, text }) => [path, text])) }),
    },
  };
}

function summarize({ id, createdAt, agent, changeSet, steps, progress }: Walkthrough) {
  const { source, commits, repoRoot, pullRequest } = changeSet;
  const visited = steps.filter((step) => progress.visited.includes(step.id)).length;
  const summary: SavedSummary = {
    id,
    createdAt,
    agent: agent.model,
    source,
    commits,
    repoRoot,
    ...(pullRequest && { pullRequest }),
    steps: steps.length,
    visited,
  };
  return summary;
}

function blocksById(changeSet: ChangeSet): Map<string, ChangeBlock> {
  return new Map(
    changeSet.files.flatMap((file) => file.blocks).map((block) => [block.id, block] as const),
  );
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}
