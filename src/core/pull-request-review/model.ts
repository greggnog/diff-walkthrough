import { z } from 'zod';
import { commitIdSchema } from '../walkthrough/model.ts';

// Described in specs/002-github-pr-review/data-model.md.

/** GitHub's own limit. */
export const MAX_COMMENT_LENGTH = 65_536;

const lineNumber = z.int().positive();

export const commentLocationSchema = z
  .object({
    /** The current path, or the old one if the file was deleted. */
    path: z.string().min(1),
    side: z.enum(['before', 'after']),
    startLine: lineNumber,
    line: lineNumber,
  })
  .refine(({ startLine, line }) => startLine <= line, 'The last line is before the first');

const pullRequestIdShape = {
  owner: z.string().min(1),
  repo: z.string().min(1),
  number: z.int().positive(),
};

/** Its place in a newer version is worked out when it is shown, so it always keeps its original lines. */
export const draftCommentSchema = z.object({
  id: z.uuid(),
  ...pullRequestIdShape,
  /** The version that `location` refers to. */
  head: commitIdSchema,
  location: commentLocationSchema,
  /** The text of those lines, to find them again after new commits. */
  lineText: z.string(),
  body: z
    .string()
    .max(MAX_COMMENT_LENGTH)
    .refine((body) => body.trim() !== '', 'The comment is empty'),
  updatedAt: z.iso.datetime(),
});

export const reviewSubmissionSchema = z.object({
  ...pullRequestIdShape,
  head: commitIdSchema,
  account: z.string().min(1),
  decision: z.enum(['comment', 'approve', 'request changes']),
  /** May be empty. */
  body: z.string().max(MAX_COMMENT_LENGTH),
  /** A draft that is edited after this is not deleted with the others. */
  drafts: z.array(draftCommentSchema.pick({ id: true, updatedAt: true })),
  /** GitHub's IDs of the account's reviews from before, so that none of them is taken for this one. */
  earlierReviews: z.array(z.string()),
  /** GitHub's time just before sending. */
  startedAt: z.iso.datetime(),
});

export type CommentLocation = z.infer<typeof commentLocationSchema>;
export type DraftComment = z.infer<typeof draftCommentSchema>;
export type ReviewSubmission = z.infer<typeof reviewSubmissionSchema>;
export type PullRequestId = Pick<DraftComment, 'owner' | 'repo' | 'number'>;

/** GitHub ignores case in names. */
export function isSamePullRequest(a: PullRequestId, b: PullRequestId): boolean {
  const key = ({ owner, repo, number }: PullRequestId) =>
    `${owner}/${repo}#${number}`.toLowerCase();
  return key(a) === key(b);
}
