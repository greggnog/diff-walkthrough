import { useEffect, useState } from 'preact/hooks';
import type { CommentLocation } from '../core/pull-request-review/model.ts';
import type {
  DraftsView,
  DraftView,
  FileView,
  PanelMessage,
  Problem,
} from '../extension/messages.ts';

/** The comment that is being written. It is remembered while the panel is hidden, but it is not a draft yet. */
export interface EditorState {
  id: string;
  /** The page it was opened on: a step ID, or one of the other pages. */
  page: string;
  /** Left out for a new comment. */
  draftId?: string;
  /** Missing for a draft whose lines are not in this version. */
  location?: CommentLocation;
  text: string;
  original: string;
  /** The next line that is selected becomes its place. */
  isMoving?: boolean;
}

export interface DraftResult {
  editorId: string;
  problem?: Problem;
}

export interface Drafting {
  view: DraftsView;
  editor: EditorState | undefined;
  isSaving: boolean;
  problem: Problem | undefined;
  /** Starts a comment, moves the open one if that was asked for, or extends it to more lines. */
  selectLine: (page: string, file: FileView, place: LinePlace, isExtending: boolean) => void;
  /** Fills in a comment, which is not saved until the reviewer does so. */
  suggest: (page: string, location: CommentLocation, text: string) => void;
  edit: (page: string, draft: DraftView) => void;
  change: (changes: Partial<Pick<EditorState, 'text' | 'location' | 'isMoving'>>) => void;
  save: () => void;
  discard: () => void;
  remove: (draft: DraftView) => void;
}

export interface LinePlace {
  side: CommentLocation['side'];
  line: number;
}

const OTHER_OPEN: Problem = {
  message: 'You have another comment that is not saved.',
  whatToDo: 'Save or discard it first.',
};

const cannotExtend = (reason: string): Problem => ({
  message: `This comment cannot be extended to that line, because ${reason}.`,
  whatToDo: 'Choose a closer line, or save this comment and write another one.',
});

/** The part of the diff around a line in which a comment can be, or undefined if none is accepted there. */
export function sectionOf(
  file: FileView,
  { side, line }: LinePlace,
): [from: number, to: number] | undefined {
  return file.commentable?.[side].find(([from, to]) => from <= line && line <= to);
}

/** The side that a comment on a row belongs to: the old version only for removed lines. */
export function placeOf(row: { type: string; oldLine?: number; newLine?: number }): LinePlace {
  return row.type === 'removed'
    ? { side: 'before', line: row.oldLine! }
    : { side: 'after', line: row.newLine! };
}

interface Options {
  view: DraftsView;
  editor: EditorState | undefined;
  setEditor: (editor: EditorState | undefined) => void;
  result: DraftResult | undefined;
  send: (message: PanelMessage) => void;
  onMove: (page: string) => void;
}

export function useDrafting({ view, editor, setEditor, result, send, onMove }: Options): Drafting {
  const [isSaving, setIsSaving] = useState(false);
  const [problem, setProblem] = useState<Problem>();

  useEffect(() => {
    if (!result || result.editorId !== editor?.id) return;
    setIsSaving(false);
    setProblem(result.problem);
    if (!result.problem) setEditor(undefined);
  }, [result]);

  const replace = (next: Omit<EditorState, 'id' | 'original'>) => {
    if (editor && (isSaving || editor.text !== editor.original)) {
      setProblem(OTHER_OPEN);
      onMove(editor.page);
      return;
    }
    setProblem(undefined);
    setEditor({ ...next, id: crypto.randomUUID(), original: next.text });
  };

  return {
    view,
    editor,
    isSaving,
    problem,
    selectLine(page, file, place, isExtending) {
      const { side, line } = place;
      const location = { path: file.path, side, startLine: line, line };
      if (editor?.isMoving && !isSaving) {
        setProblem(undefined);
        setEditor({ ...editor, isMoving: false, page, location });
        return;
      }
      const old = editor?.location;
      const isSamePart =
        old?.path === file.path &&
        old.side === side &&
        sectionOf(file, place) === sectionOf(file, { side, line: old.line });
      if (editor && old && isExtending && !isSaving) {
        if (!isSamePart) {
          setProblem(
            cannotExtend(
              old.path === file.path && old.side !== side
                ? 'one comment cannot cover both removed lines and other lines'
                : 'it is in another part of the changes',
            ),
          );
          if (editor.page !== page) onMove(editor.page);
          return;
        }
        setProblem(undefined);
        const startLine = Math.min(old.startLine, line);
        setEditor({ ...editor, location: { ...old, startLine, line: Math.max(old.line, line) } });
        return;
      }
      replace({ page, location, text: '' });
    },
    suggest: (page, location, text) => replace({ page, location, text }),
    edit: (page, { id, location, body }) =>
      replace({ page, draftId: id, ...(location && { location }), text: body }),
    change(changes) {
      if (!editor || isSaving) return;
      setProblem(undefined);
      setEditor({ ...editor, ...changes });
    },
    save() {
      if (!editor || isSaving) return;
      const { id, draftId, location, text } = editor;
      setIsSaving(true);
      setProblem(undefined);
      send({
        type: 'saveDraft',
        editorId: id,
        ...(draftId !== undefined && { draftId }),
        ...(location && { location }),
        body: text,
      });
    },
    discard() {
      setProblem(undefined);
      setEditor(undefined);
    },
    remove({ id }) {
      if (editor?.draftId === id) setEditor(undefined);
      send({ type: 'deleteDraft', draftId: id });
    },
  };
}
