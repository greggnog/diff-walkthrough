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

export type StepCheck = { problems: string[] } | { content: StepContent; sourceCheck: SourceCheck };

/** Unless the source was `found`, the reason is shown as inferred. */
export type SourceCheck = 'found' | 'none' | 'unknownLocation' | 'quoteNotFound';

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

  const { source, sourceCheck } = await checkSource(why.source, context);
  return {
    content: {
      before,
      after,
      why: { text: why.text, source },
      doubleCheck,
      ...(complexity !== undefined && { complexity }),
      ...(architecture !== undefined && { architecture }),
    },
    sourceCheck,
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
): Promise<{ source: ReasonSource; sourceCheck: SourceCheck }> {
  const inferred = { kind: 'inferred' } as const;
  if (!source) return { source: inferred, sourceCheck: 'none' };
  const found = await findSources(source, context);
  if (found.length === 0) return { source: inferred, sourceCheck: 'unknownLocation' };
  const quote = plain(source.quote);
  for (const { location, content } of found) {
    if (isQuoted(quote, content)) return { source: { ...source, location }, sourceCheck: 'found' };
  }
  return { source: inferred, sourceCheck: 'quoteNotFound' };
}

/**
 * Every text of the given kind, starting with the named one. Agents often copy a quote correctly but describe where
 * it is in their own words. The quote is still checked, and the step shows where it was really found.
 */
async function findSources(
  { kind, location }: QuotedReason,
  { changeSet, background, files }: StepCheckContext,
): Promise<{ location: string; content: string }[]> {
  switch (kind) {
    case 'commit':
      return namedFirst(
        changeSet.commits.map(({ sha, message }) => ({ location: sha, content: message })),
        (sha) => location.length >= 7 && sha.startsWith(location),
      );
    case 'note':
      return background.note === undefined ? [] : [{ location: '', content: background.note }];
    case 'prompt':
      return namedFirst(
        background.prompts.map((prompt) => ({
          location: prompt.conversationId,
          content: prompt.text,
        })),
        (id) => id === location,
      );
    case 'pull request': {
      const { title, description } = changeSet.pullRequest ?? {};
      const texts = [
        ...(background.useTitle && title !== undefined
          ? [{ location: 'title', content: title }]
          : []),
        ...(background.useDescription && description !== undefined
          ? [{ location: 'description', content: description }]
          : []),
      ];
      return namedFirst(texts, (name) => name === location);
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

function namedFirst<T extends { location: string }>(
  sources: T[],
  isNamed: (location: string) => boolean,
): T[] {
  return [
    ...sources.filter(({ location }) => isNamed(location)),
    ...sources.filter(({ location }) => !isNamed(location)),
  ];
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
