import { z } from 'zod';

// The fields and their rules are described in specs/001-change-walkthrough/data-model.md.

/** Version of the saved walkthrough format. */
export const FORMAT_VERSION = 1;

const text = z.string().trim().min(1);

export const changeLineSchema = z.object({
  type: z.enum(['removed', 'added']),
  /** Line number in the old file for removed lines, and in the new file for added lines. */
  line: z.int().positive(),
  text: z.string(),
});

export const changeBlockSchema = z.object({
  id: z.string().regex(/^C[1-9]\d*$/),
  lines: z.array(changeLineSchema).min(1),
  hash: z.string(),
});

export const fileStatusSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('included') }),
  z.object({
    state: z.literal('excluded'),
    reason: z.enum(['generated', 'binary', 'submodule', 'behind a link', 'by developer']),
  }),
]);

export const changedFileSchema = z
  .object({
    /** Null for added files. */
    oldPath: z.string().min(1).nullable(),
    /** Null for deleted files. */
    newPath: z.string().min(1).nullable(),
    kind: z.enum(['added', 'modified', 'deleted', 'renamed', 'binary', 'submodule']),
    status: fileStatusSchema,
    blocks: z.array(changeBlockSchema),
  })
  .refine((file) => file.oldPath !== null || file.newPath !== null, 'A file needs a path');

/** A full ID, because Git receives it as an argument. */
export const commitIdSchema = z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/);

export const changeSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('uncommitted') }),
  z.object({
    kind: z.literal('branch'),
    /** Full names, such as `refs/heads/main`. */
    base: z.string(),
    head: z.string(),
    mergeBase: z.string(),
  }),
  z.object({
    kind: z.literal('commit'),
    sha: z.string(),
    /** Null for the first commit in a repository. */
    parent: z.string().nullable(),
    /** Merge commits are compared with their first parent only. */
    isMerge: z.boolean(),
  }),
  z.object({
    kind: z.literal('pullRequest'),
    owner: z.string(),
    repo: z.string(),
    number: z.int().positive(),
    mergeBase: commitIdSchema,
    head: commitIdSchema,
  }),
]);

/** Described in specs/002-github-pr-review/data-model.md. */
export const pullRequestSchema = z.object({
  id: z.string().min(1),
  url: z.string(),
  title: z.string(),
  /** May be empty. */
  description: z.string(),
  /** Empty if the account was deleted. */
  author: z.string(),
  state: z.enum(['open', 'draft', 'closed', 'merged']),
  baseBranch: z.string(),
  /** Includes the owner if the branch is in a fork. */
  headBranch: z.string(),
  totals: z.object({
    files: z.int().nonnegative(),
    addedLines: z.int().nonnegative(),
    removedLines: z.int().nonnegative(),
  }),
  missingCommitMessages: z.int().nonnegative(),
});

export const changeSetSchema = z.object({
  source: changeSourceSchema,
  repoRoot: z.string(),
  files: z.array(changedFileSchema),
  commits: z.array(z.object({ sha: z.string(), message: z.string() })),
  fingerprint: z.string(),
  /** Only for pull requests. Not part of the fingerprint. */
  pullRequest: pullRequestSchema.optional(),
});

export const backgroundSchema = z.object({
  note: z.string().optional(),
  /** Only for pull requests: whether the agent may see the title and the description. */
  useTitle: z.boolean().optional(),
  useDescription: z.boolean().optional(),
  prompts: z.array(z.object({ conversationId: z.string(), time: z.string(), text: z.string() })),
});

export const codeReferenceSchema = z.object({
  blockId: z.string(),
  /** First and last position within the block, starting at 1. Left out for the whole block. */
  from: z.int().positive().optional(),
  to: z.int().positive().optional(),
});

const quotedReasonSchema = z.object({
  kind: z.enum(['commit', 'comment', 'document', 'note', 'prompt', 'pull request']),
  location: z.string(),
  quote: text,
});

export const reasonSourceSchema = z.union([
  z.object({ kind: z.literal('inferred') }),
  quotedReasonSchema,
]);

const stepBase = { id: text, title: text, refs: z.array(codeReferenceSchema).min(1) };

export const stepContentSchema = z.object({
  /** Null when there was no earlier behavior. */
  before: text.nullable(),
  after: text,
  why: z.object({ text, source: reasonSourceSchema }),
  doubleCheck: z.array(text),
  complexity: text.optional(),
  architecture: text.optional(),
});

export const stepSchema = z.discriminatedUnion('status', [
  z.object({ ...stepBase, status: z.literal('pending') }),
  z.object({ ...stepBase, status: z.literal('failed') }),
  z.object({ ...stepBase, status: z.literal('ready'), ...stepContentSchema.shape }),
]);

export const uncoveredReasonSchema = z.enum([
  'generated',
  'binary',
  'submodule',
  'behind a link',
  'excluded',
  'no changed lines',
  'step failed',
  'walkthrough stopped',
  'not explained by the agent',
]);

export const uncoveredSchema = z.union([
  z.object({ ...codeReferenceSchema.shape, reason: uncoveredReasonSchema }),
  /** A whole file that has no blocks. */
  z.object({ path: z.string(), reason: uncoveredReasonSchema }),
]);

export const walkthroughSchema = z.object({
  formatVersion: z.literal(FORMAT_VERSION),
  id: z.string(),
  createdAt: z.string(),
  changeSet: changeSetSchema,
  background: backgroundSchema,
  agent: z.object({ kind: z.enum(['claude-code', 'vscode-model']), model: z.string() }),
  state: z.enum(['preparing', 'outlining', 'explaining', 'complete', 'incomplete']),
  overview: z.object({ purpose: text, orderReason: text }).optional(),
  steps: z.array(stepSchema),
  uncovered: z.array(uncoveredSchema),
  progress: z.object({ visited: z.array(z.string()), current: z.string().optional() }),
});

export type ChangeLine = z.infer<typeof changeLineSchema>;
export type ChangeBlock = z.infer<typeof changeBlockSchema>;
export type ChangedFile = z.infer<typeof changedFileSchema>;
export type ChangeSource = z.infer<typeof changeSourceSchema>;
export type PullRequest = z.infer<typeof pullRequestSchema>;
export type ChangeSet = z.infer<typeof changeSetSchema>;
export type Background = z.infer<typeof backgroundSchema>;
export type CodeReference = z.infer<typeof codeReferenceSchema>;
export type ReasonSource = z.infer<typeof reasonSourceSchema>;
export type QuotedReason = z.infer<typeof quotedReasonSchema>;
export type StepContent = z.infer<typeof stepContentSchema>;
export type Step = z.infer<typeof stepSchema>;
export type Uncovered = z.infer<typeof uncoveredSchema>;
export type UncoveredReason = z.infer<typeof uncoveredReasonSchema>;
export type Walkthrough = z.infer<typeof walkthroughSchema>;

/** The path to show for a file: the new one, or the old one if the file was deleted. */
export function filePath(file: ChangedFile): string {
  return (file.newPath ?? file.oldPath)!;
}
