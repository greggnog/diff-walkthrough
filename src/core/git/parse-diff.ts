import { createHash } from 'node:crypto';
import gitdiffParser from 'gitdiff-parser';
import type { ChangeBlock, ChangedFile, ChangeLine } from '../walkthrough/model.ts';

/** Options for `git diff` that make its output independent of the developer's own Git settings. */
export const DIFF_OPTIONS = [
  '--patch-with-raw',
  '-z',
  '-M',
  '--unified=3',
  '--inter-hunk-context=0',
  '--no-color',
  '--no-ext-diff',
  '--no-textconv',
  '--no-relative',
  '--submodule=short',
  '--src-prefix=a/',
  '--dst-prefix=b/',
];

export type DiffRow =
  | { type: 'context'; oldLine: number; newLine: number; text: string }
  /** One changed line: a position, starting at 1, in a block. */
  | { type: 'change'; block: ChangeBlock; position: number };

export interface DiffHunk {
  header: string;
  rows: DiffRow[];
}

export interface ParsedFile {
  file: ChangedFile;
  hunks: DiffHunk[];
}

/** Hands out C1, C2, ... across all files of one change set. */
export type NextBlockId = () => string;

export function blockIds(): NextBlockId {
  let last = 0;
  return () => `C${++last}`;
}

interface RawEntry {
  oldMode: string;
  newMode: string;
  status: string;
  oldPath: string;
  newPath: string;
}

const SUBMODULE_MODE = '160000';

/**
 * Reads the output of `git diff` with DIFF_OPTIONS. Paths and kinds come from Git's raw listing, which is
 * exact for every file name. gitdiff-parser reads only the hunks, because the names in a patch are
 * ambiguous when they contain spaces or quotes.
 */
export function parseDiff(output: string, nextId: NextBlockId): ParsedFile[] {
  const { entries, patch } = splitRawListing(output);
  // Lines of a file's content always start with a space, "+", "-", or "\" in a patch.
  const patches = patch.split(/^(?=diff --git )/m).filter((part) => part !== '');
  let next = 0;

  const files = entries.map((entry) => {
    // Git describes a change of type, such as a file that became a link, as a deletion and an addition.
    const own = patches.slice(next, (next += entry.status === 'T' ? 2 : 1));
    return parseFile(entry, own, nextId);
  });
  if (next !== patches.length) {
    throw new Error(`Git listed ${entries.length} files but returned ${patches.length} patches`);
  }
  return files;
}

function splitRawListing(output: string): { entries: RawEntry[]; patch: string } {
  const entries: RawEntry[] = [];
  let at = 0;
  const field = () => {
    const end = output.indexOf('\0', at);
    if (end === -1) throw new Error('Unexpected end of the file list from Git');
    const value = output.slice(at, end);
    at = end + 1;
    return value;
  };
  while (output[at] === ':') {
    const [oldMode = '', newMode = '', , , statusField = ''] = field().slice(1).split(' ');
    const status = statusField[0] ?? '';
    const oldPath = field();
    const newPath = status === 'R' || status === 'C' ? field() : oldPath;
    entries.push({ oldMode, newMode, status, oldPath, newPath });
  }
  if (output[at] === '\0') at++;
  return { entries, patch: output.slice(at) };
}

const KINDS: Record<string, ChangedFile['kind']> = {
  A: 'added',
  C: 'added',
  D: 'deleted',
  R: 'renamed',
};

function parseFile(entry: RawEntry, patches: string[], nextId: NextBlockId): ParsedFile {
  const kind = KINDS[entry.status] ?? 'modified';
  const file: ChangedFile = {
    oldPath: kind === 'added' ? null : entry.oldPath,
    newPath: kind === 'deleted' ? null : entry.newPath,
    kind,
    status: { state: 'included' },
    blocks: [],
  };
  if (entry.oldMode === SUBMODULE_MODE || entry.newMode === SUBMODULE_MODE) {
    return { file: withoutText(file, 'submodule'), hunks: [] };
  }

  // Checked here because gitdiff-parser misses this line when it directly follows the file's header.
  if (patches.some((patch) => /^Binary files .* differ$/m.test(patch))) {
    return { file: withoutText(file, 'binary'), hunks: [] };
  }

  const hunks: DiffHunk[] = [];
  for (const hunk of patches
    .flatMap((patch) => gitdiffParser.parse(patch))
    .flatMap((part) => part.hunks)) {
    const rows: DiffRow[] = [];
    let run: ChangeLine[] = [];
    const endRun = () => {
      if (run.length === 0) return;
      const block = createBlock(nextId(), file, run);
      file.blocks.push(block);
      rows.push(
        ...run.map((_, index) => ({ type: 'change' as const, block, position: index + 1 })),
      );
      run = [];
    };
    for (const change of hunk.changes) {
      if (change.type === 'normal') {
        endRun();
        rows.push({
          type: 'context',
          oldLine: change.oldLineNumber,
          newLine: change.newLineNumber,
          text: change.content,
        });
      } else {
        run.push({
          type: change.type === 'insert' ? 'added' : 'removed',
          line: change.lineNumber,
          text: change.content,
        });
      }
    }
    endRun();
    hunks.push({ header: hunk.content, rows });
  }
  return { file, hunks };
}

export function withoutText(file: ChangedFile, kind: 'binary' | 'submodule'): ChangedFile {
  return { ...file, kind, status: { state: 'excluded', reason: kind }, blocks: [] };
}

/** Describes a new file that Git does not track yet, as if it had been added. */
export function parseUntrackedFile(path: string, content: Buffer, nextId: NextBlockId): ParsedFile {
  const file: ChangedFile = {
    oldPath: null,
    newPath: path,
    kind: 'added',
    status: { state: 'included' },
    blocks: [],
  };
  if (isBinary(content)) return { file: withoutText(file, 'binary'), hunks: [] };
  const lines = splitLines(content.toString('utf8'));
  if (lines.length === 0) return { file, hunks: [] };

  const block = createBlock(
    nextId(),
    file,
    lines.map((text, index) => ({ type: 'added', line: index + 1, text })),
  );
  file.blocks.push(block);
  const rows = lines.map((_, index) => ({ type: 'change' as const, block, position: index + 1 }));
  return { file, hunks: [{ header: `@@ -0,0 +1,${lines.length} @@`, rows }] };
}

/** The same rule that Git uses: a zero byte near the start. */
export function isBinary(content: Buffer): boolean {
  return content.subarray(0, 8000).includes(0);
}

export function splitLines(content: string): string[] {
  const lines = content.split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

/** Line numbers are left out of the hash, so lines that only moved still match. */
function createBlock(id: string, file: ChangedFile, lines: ChangeLine[]): ChangeBlock {
  const content = [file.newPath ?? file.oldPath, ...lines.map((line) => [line.type, line.text])];
  const hash = createHash('sha256').update(JSON.stringify(content)).digest('hex');
  return { id, lines, hash };
}
