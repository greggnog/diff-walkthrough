import type { ComponentChildren } from 'preact';
import type { DiffGap, DiffViewRow } from '../core/walkthrough/diff-types.ts';
import type { ExistingThread } from '../github/threads.ts';
import type { CodePiece, CommentsView, FileView, PanelMessage } from '../extension/messages.ts';
import { describeLines as describeLocation } from './drafts.tsx';
import { count, ProblemMessage } from './text.tsx';
import { VisibleText } from './visible-text.tsx';

export type LineRow = Exclude<DiffViewRow<CodePiece[]>, DiffGap>;

/** GitHub uses the current path for both sides, and the old one only for deleted files. */
export function isBeside(
  { path: ownPath, location }: Pick<ExistingThread, 'path' | 'location'>,
  path: string,
  row: LineRow,
): boolean {
  if (!location || ownPath !== path) return false;
  return location.line === (location.side === 'before' ? row.oldLine : row.newLine);
}

/** The comments that no step shows beside its code. */
export function findOthers(threads: ExistingThread[], files: FileView[]): ExistingThread[] {
  return threads.filter(
    (thread) =>
      !files.some(({ path, rows }) =>
        rows.some((row) => row.type !== 'gap' && isBeside(thread, path, row)),
      ),
  );
}

/** One conversation. Everything in it was written by others, so it is shown as plain text. */
export function Thread({
  thread,
  isListed = false,
}: {
  thread: ExistingThread;
  isListed?: boolean;
}) {
  const { path, isResolved, isOutdated, comments, missingComments } = thread;
  const labels = [describeLines(thread), isOutdated && 'outdated', isResolved && 'resolved'];
  const summary = (
    <>
      {isListed && (
        <span class="path">
          <VisibleText text={path} />{' '}
        </span>
      )}
      {count(comments.length + missingComments, 'comment')}
      <span class="detail"> ({labels.filter((label) => label !== false).join(', ')})</span>
    </>
  );
  return (
    <details class="thread" open={!isResolved}>
      <summary>{summary}</summary>
      {comments.map(({ author, time, text, isPending }, index) => (
        <div key={index} class="comment">
          <p class="detail">
            <strong>
              <VisibleText text={author === '' ? 'Deleted account' : author} />
            </strong>{' '}
            {new Date(time).toLocaleString()}
            {isPending && <span class="badge">Not submitted yet</span>}
          </p>
          <p class="written">
            <VisibleText text={text} />
          </p>
        </div>
      ))}
      {missingComments > 0 && (
        <p class="detail">{count(missingComments, 'more comment')} on GitHub.</p>
      )}
    </details>
  );
}

function describeLines({ location, isOutdated }: ExistingThread): string {
  if (!location) return isOutdated ? 'on an older version' : 'no line in this version';
  return describeLocation({ path: '', ...location });
}

interface PageProps {
  comments: CommentsView;
  others: ExistingThread[];
  heading: ComponentChildren;
  send: (message: PanelMessage) => void;
}

/** Lists the comments that are not beside the code of a step. */
export function CommentsPage({ comments, others, heading, send }: PageProps) {
  return (
    <>
      {heading}
      {comments.state === 'loading' && <p class="detail">Loading the comments from GitHub…</p>}
      {comments.state === 'failed' && (
        <>
          <p>The comments on this pull request could not be loaded, so none are shown.</p>
          <ProblemMessage problem={comments.problem} send={send} />
          <p>
            <button type="button" class="secondary" onClick={() => send({ type: 'loadComments' })}>
              Try again
            </button>
          </p>
        </>
      )}
      {comments.state === 'loaded' && (
        <>
          <p>
            {comments.threads.length === 0
              ? 'Nobody has commented on the code yet.'
              : others.length === 0
                ? 'Every comment on the code is shown in the steps, below its line.'
                : 'These comments are not beside the code of any step. The others are shown in the steps, below their lines.'}
          </p>
          {!comments.isComplete && (
            <p>There are more comments than can be shown here. Read the others on GitHub.</p>
          )}
          {others.map((thread, index) => (
            <Thread key={index} thread={thread} isListed />
          ))}
        </>
      )}
      <p>
        <button type="button" class="link" onClick={() => send({ type: 'openOnGitHub' })}>
          Open the pull request on GitHub
        </button>
      </p>
    </>
  );
}
