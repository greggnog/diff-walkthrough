import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { CommentLocation } from '../core/pull-request-review/model.ts';
import type { DraftView } from '../extension/messages.ts';
import type { Drafting } from './drafting.ts';
import { count, ProblemMessage, Warning } from './text.tsx';
import { VisibleText } from './visible-text.tsx';

export function describeLines({ side, startLine, line }: CommentLocation): string {
  const lines = startLine === line ? `line ${line}` : `lines ${startLine} to ${line}`;
  return side === 'before' ? `old ${lines}` : lines;
}

interface EditorProps {
  drafting: Drafting;
  /** The first line that the comment can start at. */
  firstLine?: number | undefined;
}

/** Nothing is saved until the reviewer selects Save draft. */
export function CommentEditor({ drafting, firstLine }: EditorProps) {
  const { editor, isSaving, problem } = drafting;
  const [isDiscarding, setIsDiscarding] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => input.current?.focus(), [editor?.id, editor?.isMoving]);
  if (!editor) return null;

  const { location, text, original, draftId, isMoving } = editor;
  const isEmpty = text.trim() === '';
  const starts =
    location && firstLine !== undefined && firstLine < location.line
      ? Array.from({ length: location.line - firstLine + 1 }, (_, index) => firstLine + index)
      : [];
  const save = () => {
    if (!isEmpty) drafting.save();
  };
  return (
    <form
      class="draft"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <p>
        <label for="comment">
          <strong>
            {draftId === undefined ? 'New comment' : 'Edit draft'}
            {location && ` on ${describeLines(location)}`}
          </strong>
        </label>{' '}
        <span class="badge">{draftId === undefined ? 'Not saved' : 'Not posted'}</span>
      </p>
      {starts.length > 0 && location && (
        <p>
          <label>
            First line{' '}
            <select
              value={location.startLine}
              disabled={isSaving}
              onChange={(event) =>
                drafting.change({
                  location: { ...location, startLine: Number(event.currentTarget.value) },
                })
              }
            >
              {starts.map((line) => (
                <option key={line} value={line}>
                  {line}
                </option>
              ))}
            </select>
          </label>
        </p>
      )}
      <textarea
        id="comment"
        ref={input}
        rows={4}
        value={text}
        disabled={isSaving}
        aria-describedby="comment-help"
        onInput={(event) => drafting.change({ text: event.currentTarget.value })}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return;
          event.preventDefault();
          save();
        }}
      />
      <p class="detail" id="comment-help">
        Drafts stay on this computer and are not on GitHub. Text that is not saved is lost when you
        close this tab.
      </p>
      {problem && <ProblemMessage problem={problem} />}
      {isMoving && (
        <Warning>
          Select the number of a line, in any step, to put this comment there.{' '}
          <button type="button" class="link" onClick={() => drafting.change({ isMoving: false })}>
            Leave it where it is
          </button>
        </Warning>
      )}
      {isDiscarding ? (
        <Confirm
          question="Discard what you wrote?"
          action="Discard"
          onConfirm={drafting.discard}
          onCancel={() => setIsDiscarding(false)}
        />
      ) : (
        <div class="actions">
          <button type="submit" disabled={isEmpty || isSaving}>
            {isSaving ? 'Saving…' : 'Save draft'}
          </button>
          <button
            type="button"
            class="secondary"
            disabled={isSaving}
            onClick={() => (text === original ? drafting.discard() : setIsDiscarding(true))}
          >
            Cancel
          </button>
          {!isMoving && (
            <button
              type="button"
              class="link"
              disabled={isSaving}
              onClick={() => drafting.change({ isMoving: true })}
            >
              Choose another line
            </button>
          )}
        </div>
      )}
    </form>
  );
}

interface ConfirmProps {
  question: string;
  action: string;
  onConfirm: () => void;
  onCancel: () => void;
}

function Confirm({ question, action, onConfirm, onCancel }: ConfirmProps) {
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => keep.current?.focus(), []);
  return (
    <div class="actions" role="group" aria-label={question}>
      <span>{question}</span>
      <button type="button" onClick={onConfirm}>
        {action}
      </button>
      <button type="button" class="secondary" ref={keep} onClick={onCancel}>
        Keep it
      </button>
    </div>
  );
}

interface DraftProps {
  draft: DraftView;
  page: string;
  drafting: Drafting;
  isListed?: boolean;
}

export function Draft({ draft, page, drafting, isListed = false }: DraftProps) {
  const [isDeleting, setIsDeleting] = useState(false);
  const { location, original, lineText, body } = draft;
  const place = location ?? original;
  return (
    <div class="draft">
      <p class="detail">
        <strong>Your draft</strong>{' '}
        {isListed && (
          <span class="path">
            <VisibleText text={place.path} />
          </span>
        )}{' '}
        ({describeLines(place)})<span class="badge">Not posted</span>
      </p>
      {!location && (
        <Warning>
          These lines changed or are not in this version, so this draft has no place in it. Edit it
          to choose another line, or delete it. It was written for:
          <pre>
            <VisibleText text={lineText} />
          </pre>
        </Warning>
      )}
      <p class="written">
        <VisibleText text={body} />
      </p>
      {isDeleting ? (
        <Confirm
          question="Delete this draft?"
          action="Delete"
          onConfirm={() => drafting.remove(draft)}
          onCancel={() => setIsDeleting(false)}
        />
      ) : (
        <p class="links">
          <button type="button" class="link" onClick={() => drafting.edit(page, draft)}>
            Edit
          </button>{' '}
          <button type="button" class="link" onClick={() => setIsDeleting(true)}>
            Delete
          </button>
        </p>
      )}
    </div>
  );
}

interface PageProps {
  page: string;
  drafting: Drafting;
  heading: ComponentChildren;
}

/** Every draft of the pull request, wherever its lines are. */
export function DraftsPage({ page, drafting, heading }: PageProps) {
  const { view, editor } = drafting;
  return (
    <>
      {heading}
      <p>
        {view.drafts.length === 0
          ? 'You have no drafts. Select the number of a line in a step to comment on it.'
          : 'Only you can see these. They are saved on this computer and are not on GitHub.'}
      </p>
      {view.unreadable > 0 && (
        <Warning>
          {count(view.unreadable, 'saved draft')} could not be read. The damaged files were kept,
          and may belong to another pull request.
        </Warning>
      )}
      {view.drafts.map((draft) =>
        editor?.page === page && editor.draftId === draft.id ? (
          <CommentEditor key={draft.id} drafting={drafting} />
        ) : (
          <Draft key={draft.id} draft={draft} page={page} drafting={drafting} isListed />
        ),
      )}
    </>
  );
}
