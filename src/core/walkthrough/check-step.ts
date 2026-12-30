import { z } from 'zod';
import type { FileAccess } from '../git/file-access.ts';
import { includedBlocks, rangeOf } from './check-outline.ts';
import type {
  Background,
  ChangeSet,
  CodeReference,
  QuotedReason,
  ReasonSource,
  StepContent,
} from './model.ts';

const MAX_SENTENCES = 2;
const MAX_CHARACTERS = 400;
const LIMIT = `At most ${MAX_SENTENCES} sentences and ${MAX_CHARACTERS} characters.`;

const text = z.string().trim().min(1);

export const submittedStepSchema = z.object({
  id: text.describe('A step ID from the accepted outline'),
  before: text
    .nullable()
    .describe(`How it behaved before, or null if there was no such behavior. ${LIMIT}`),
  after: text.describe(`How it behaves now. ${LIMIT}`),
  why: z.object({
    text: text.describe(`Why it was changed. ${LIMIT}`),
    source: z
      .object({
        kind: z.enum(['commit', 'comment', 'document', 'note', 'prompt', 'pull request']),
        location: z
          .string()
          .describe(
            'The commit SHA, file path, or conversation ID. For a pull request, "title" or "description". Empty for a note.',
          ),
        quote: text.describe('Short exact text copied from the source'),
      })
      .optional()
      .describe('Where the reason is stated. Leave this out if you inferred the reason.'),
  }),
  doubleCheck: z
    .array(text)
    .describe('Short things the reviewer should double-check. May be empty.'),
  complexity: text.optional().describe('Only if there is something useful to say'),
  architecture: text.optional().describe('Only if there is something useful to say'),
});

export type SubmittedStep = z.infer<typeof submittedStepSchema>;

export interface StepCheckContext {
  changeSet: ChangeSet;
  background: Background;
  files: FileAccess;
}

export type StepCheck =
  | { problems: string[] }
  /** `sourceRejected` means that the quote was not found, so the reason is shown as inferred. */
  | { content: StepContent; sourceRejected: boolean };

export async function checkStep(
  submitted: SubmittedStep,
  refs: CodeReference[],
  context: StepCheckContext,
): Promise<StepCheck> {
  const { before, after, why, doubleCheck, complexity, architecture } = submitted;
  const problems = Object.entries({ before, after, 'why.text': why.text }).flatMap(
    ([name, value]) => (value === null ? [] : lengthProblems(name, value)),
  );
  if (before === null && removesLines(refs, context.changeSet)) {
    problems.push('before: this step removes lines, so describe the old behavior.');
  }
  if (problems.length > 0) return { problems };

  const source = await checkSource(why.source, context);
  return {
    content: {
      before,
      after,
      why: { text: why.text, source },
      doubleCheck,
      ...(complexity !== undefined && { complexity }),
      ...(architecture !== undefined && { architecture }),
    },
    sourceRejected: why.source !== undefined && source.kind === 'inferred',
  };
}

const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });

function lengthProblems(name: string, value: string): string[] {
  // Code such as `list.map(x)` must not be mistaken for the end of a sentence.
  const prose = value.replace(/`[^`]*`/g, 'code');
  const problems: string[] = [];
  const count = [...sentences.segment(prose)].filter(({ segment }) => segment.trim() !== '').length;
  if (count > MAX_SENTENCES) problems.push(`${name}: use at most ${MAX_SENTENCES} sentences.`);
  if (value.length > MAX_CHARACTERS) {
    problems.push(`${name}: use at most ${MAX_CHARACTERS} characters, not ${value.length}.`);
  }
  return problems;
}

function removesLines(refs: CodeReference[], changeSet: ChangeSet): boolean {
  const blocks = includedBlocks(changeSet);
  return refs.some((ref) => {
    const block = blocks.get(ref.blockId);
    if (!block) return false;
    const { from, to } = rangeOf(ref, block);
    return block.lines.slice(from - 1, to).some((line) => line.type === 'removed');
  });
}

async function checkSource(
  source: SubmittedStep['why']['source'],
  context: StepCheckContext,
): Promise<ReasonSource> {
  if (!source) return { kind: 'inferred' };
  const quote = plain(source.quote);
  for (const { location, content } of await findSources(source, context)) {
    if (isQuoted(quote, content)) return { ...source, location };
  }
  return { kind: 'inferred' };
}

async function findSources(
  { kind, location }: QuotedReason,
  { changeSet, background, files }: StepCheckContext,
): Promise<{ location: string; content: string }[]> {
  switch (kind) {
    case 'commit':
      return changeSet.commits
        .filter((commit) => location.length >= 7 && commit.sha.startsWith(location))
        .map((commit) => ({ location: commit.sha, content: commit.message }));
    case 'note':
      return background.note === undefined ? [] : [{ location: '', content: background.note }];
    case 'prompt':
      return background.prompts
        .filter((prompt) => prompt.conversationId === location)
        .map((prompt) => ({ location, content: prompt.text }));
    case 'pull request': {
      const { title, description } = changeSet.pullRequest ?? {};
      const allowed = { title: background.useTitle, description: background.useDescription };
      const content = { title, description };
      if (location !== 'title' && location !== 'description') return [];
      const found = content[location];
      return allowed[location] && found !== undefined ? [{ location, content: found }] : [];
    }
    case 'comment':
    case 'document': {
      const versions = await Promise.all([
        files.readLines(location, 'after'),
        files.readLines(location, 'before'),
      ]);
      return versions
        .filter((lines) => lines !== undefined)
        .map((lines) => ({ location, content: lines.join('\n') }));
    }
  }
}

const MIN_QUOTE_WORDS = 3;

/** A very short quote could match by chance, so it must be a whole line, such as "Fix login". */
function isQuoted(quote: string, content: string): boolean {
  if (quote === '') return false;
  if (quote.split(' ').length >= MIN_QUOTE_WORDS) return plain(content).includes(quote);
  return content.split('\n').some((line) => plain(line) === quote);
}

/** Ignores line breaks, and the comment markers at the start of each line, when comparing quotes. */
function plain(value: string): string {
  return value
    .split('\n')
    .map((line) => withoutCommentEnd(line.replace(/^\s*(?:\/\/+|\/?\*+\/?|#+|--|<!--|>)\s?/, '')))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Not a regular expression, because one that looks for the end takes very long on a long run of spaces. */
function withoutCommentEnd(line: string): string {
  const text = line.trimEnd();
  if (text.endsWith('-->')) return text.slice(0, -3);
  if (!text.endsWith('*/')) return text;
  let end = text.length - 1;
  while (text[end - 1] === '*') end--;
  return text.slice(0, end);
}
