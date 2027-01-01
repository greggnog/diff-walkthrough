import { Fragment } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { DiffGap } from '../core/walkthrough/diff-types.ts';
import type { CodePiece, DraftView, FileView } from '../extension/messages.ts';
import type { ExistingThread } from '../github/threads.ts';
import { isBeside, Thread, type LineRow } from './comments.tsx';
import { placeOf, sectionOf, type Drafting, type LinePlace } from './drafting.ts';
import { CommentEditor, Draft } from './drafts.tsx';
import { count } from './text.tsx';
import { VisibleText } from './visible-text.tsx';

export type DiffMode = 'changes' | 'result';

const LINES_PER_CLICK = 20;

interface Props {
  /** The step or other page that shows the file. */
  page: string;
  file: FileView;
  threads: ExistingThread[];
  mode: DiffMode;
  /** Only for pull requests. */
  drafting?: Drafting | undefined;
  onShowMore: (path: string, from: number, to: number) => void;
  onOpen: (path: string, target: 'comparison' | 'file') => void;
}

/** One file in a step, as a table with a single column of code. */
export function DiffView({ page, file, threads, mode, drafting, onShowMore, onOpen }: Props) {
  const { path, oldPath, kind, rows, canOpenFile } = file;
  // Every line of a new file is new, so marking each one would only add noise.
  const isPlain = kind === 'added' || mode === 'result';
  const visible = mode === 'result' ? rows.filter((row) => row.type !== 'removed') : rows;
  const label = kind === 'renamed' ? `${oldPath} → ${path}` : path;
  const columns = isPlain ? 3 : 4;
  const table = useRef<HTMLTableElement>(null);
  const lines = useLineButtons(
    table,
    file,
    visible,
    drafting && page === drafting.editor?.page ? drafting.editor.location : undefined,
  );

  return (
    <section class="file">
      <header>
        <h3 class="path">
          <VisibleText text={label} />
        </h3>
        {kind !== 'modified' && kind !== 'renamed' && (
          <span class="badge">{kind === 'added' ? 'New file' : 'Deleted file'}</span>
        )}
        <span class="links">
          <button type="button" class="link" onClick={() => onOpen(path, 'comparison')}>
            Open comparison
          </button>
          {canOpenFile && (
            <button type="button" class="link" onClick={() => onOpen(path, 'file')}>
              Open file
            </button>
          )}
        </span>
      </header>
      {mode === 'result' && !file.adds ? (
        <p class="detail">This step only removes code from this file.</p>
      ) : (
        <div class="scroll" tabIndex={0} role="group" aria-label={`Code in ${path}`}>
          <table ref={table} class={isPlain ? 'diff plain' : 'diff'} onKeyDown={lines.onKeyDown}>
            <thead class="hidden">
              <tr>
                {!isPlain && <th scope="col">Old line</th>}
                <th scope="col">{isPlain ? 'Line' : 'New line'}</th>
                <th scope="col">Change</th>
                <th scope="col">Code</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) =>
                row.type === 'gap' ? (
                  <GapRow
                    key={`gap-${row.from}`}
                    gap={row}
                    columns={columns}
                    onShow={(from, to) => onShowMore(path, from, to)}
                  />
                ) : (
                  <Fragment key={`${row.oldLine ?? ''}-${row.newLine ?? ''}`}>
                    <CodeRow
                      row={row}
                      isPlain={isPlain}
                      hidesStartMark={
                        row.type === 'context' || kind === 'added' || kind === 'deleted'
                      }
                      isSelected={isSelected(drafting, page, path, row)}
                      isFirst={keyOf(placeOf(row)) === lines.first}
                      {...(drafting && {
                        canComment: sectionOf(file, placeOf(row)) !== undefined,
                        onSelect: (isExtending: boolean) => {
                          lines.onFocus(placeOf(row));
                          drafting.selectLine(page, file, placeOf(row), isExtending);
                        },
                      })}
                    />
                    <CommentsRow
                      threads={threads.filter((thread) => isBeside(thread, path, row))}
                      columns={columns}
                    />
                    {drafting && (
                      <DraftsRow
                        page={page}
                        file={file}
                        row={row}
                        drafting={drafting}
                        columns={columns}
                      />
                    )}
                  </Fragment>
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const SIGNS = { added: '+', removed: '−', context: '', other: '' };
const CHANGE_LABELS = {
  added: 'added',
  removed: 'removed',
  context: '',
  other: 'changed, but not part of this step',
};

interface CodeRowProps {
  row: LineRow;
  isPlain: boolean;
  /** False if the change may have added or removed the mark, which has to be visible. */
  hidesStartMark: boolean;
  isSelected: boolean;
  /** The Tab key reaches only one line of each file. The arrow keys move between the others. */
  isFirst: boolean;
  /** Left out if nothing can be commented on. */
  canComment?: boolean;
  onSelect?: (isExtending: boolean) => void;
}

function CodeRow(props: CodeRowProps) {
  const { row, isPlain, isSelected, isFirst, canComment, onSelect } = props;
  const { type, oldLine, newLine, content } = row;
  const hidesStartMark = props.hidesStartMark && (oldLine ?? 1) === 1 && (newLine ?? 1) === 1;
  const place = placeOf(row);
  const number = (side: LinePlace['side'], line: number | undefined) =>
    canComment && side === place.side ? (
      <button
        type="button"
        class="line"
        data-line={keyOf(place)}
        tabIndex={isFirst ? 0 : -1}
        aria-label={`Comment on ${side === 'before' ? 'old ' : ''}line ${line}`}
        onClick={(event) => onSelect?.(event.shiftKey)}
      >
        {line}
      </button>
    ) : (
      line
    );
  const title =
    type === 'other'
      ? 'Changed, but not part of this step'
      : canComment === false
        ? 'GitHub accepts comments only on changed lines and the lines close to them'
        : undefined;
  return (
    <tr
      class={`${isPlain && type !== 'other' ? 'context' : type}${isSelected ? ' selected' : ''}`}
      title={title}
    >
      {!isPlain && <td class="number">{number('before', oldLine)}</td>}
      <td class="number">{number('after', newLine)}</td>
      <td class="sign">
        {!isPlain && <span aria-hidden="true">{SIGNS[type]}</span>}
        <span class="hidden">{isPlain && type !== 'other' ? '' : CHANGE_LABELS[type]}</span>
      </td>
      <td class="code">
        {(hidesStartMark ? withoutStartMark(content) : content).map((piece, index) => (
          <Fragment key={index}>
            <Piece piece={piece} />
          </Fragment>
        ))}
      </td>
    </tr>
  );
}

function CommentsRow({ threads, columns }: { threads: ExistingThread[]; columns: number }) {
  if (threads.length === 0) return null;
  return (
    <tr class="comments">
      <td colSpan={columns}>
        {threads.map((thread, index) => (
          <Thread key={index} thread={thread} />
        ))}
      </td>
    </tr>
  );
}

interface DraftsRowProps {
  page: string;
  file: FileView;
  row: LineRow;
  drafting: Drafting;
  columns: number;
}

function DraftsRow({ page, file, row, drafting, columns }: DraftsRowProps) {
  const { view, editor } = drafting;
  const isHere = (location: DraftView['location']) =>
    location !== undefined && isBeside({ path: location.path, location }, file.path, row);
  const isEditing = editor?.page === page && isHere(editor.location);
  const own = view.drafts.filter(
    ({ id, location }) => isHere(location) && !(editor?.page === page && editor.draftId === id),
  );
  if (own.length === 0 && !isEditing) return null;
  return (
    <tr class="comments">
      <td colSpan={columns}>
        {own.map((draft) => (
          <Draft key={draft.id} draft={draft} page={page} drafting={drafting} />
        ))}
        {isEditing && (
          <CommentEditor drafting={drafting} firstLine={sectionOf(file, editor.location!)?.[0]} />
        )}
      </td>
    </tr>
  );
}

function isSelected(
  drafting: Drafting | undefined,
  page: string,
  path: string,
  row: LineRow,
): boolean {
  const { editor } = drafting ?? {};
  if (editor?.page !== page || editor.location?.path !== path) return false;
  const { side, startLine, line } = editor.location;
  const own = side === 'before' ? row.oldLine : row.newLine;
  return own !== undefined && own >= startLine && own <= line;
}

const keyOf = ({ side, line }: LinePlace): string => `${side}-${line}`;

/** Up and Down move between the lines that can be commented on. */
function useLineButtons(
  table: preact.RefObject<HTMLTableElement | null>,
  file: FileView,
  rows: FileView['rows'],
  open: LinePlace | undefined,
) {
  const [focused, setFocused] = useState<string>();
  const keys = rows.flatMap((row) =>
    row.type !== 'gap' && sectionOf(file, placeOf(row)) ? [keyOf(placeOf(row))] : [],
  );
  const find = (key: string) =>
    table.current?.querySelector<HTMLButtonElement>(`[data-line="${key}"]`);

  // When the editor closes, the focus returns to its line instead of getting lost.
  const wasOpen = useRef<string | undefined>(undefined);
  const openKey = open && keyOf(open);
  useEffect(() => {
    if (openKey === undefined && wasOpen.current !== undefined) {
      if (document.activeElement === document.body) find(wasOpen.current)?.focus();
    }
    wasOpen.current = openKey;
  }, [openKey]);

  return {
    first: focused !== undefined && keys.includes(focused) ? focused : keys[0],
    onFocus: (place: LinePlace) => setFocused(keyOf(place)),
    onKeyDown: (event: KeyboardEvent) => {
      const { target, key } = event;
      if (key !== 'ArrowDown' && key !== 'ArrowUp') return;
      if (!(target instanceof HTMLButtonElement) || target.dataset.line === undefined) return;
      const next = keys[keys.indexOf(target.dataset.line) + (key === 'ArrowDown' ? 1 : -1)];
      event.preventDefault();
      if (next === undefined) return;
      setFocused(next);
      find(next)?.focus();
    },
  };
}

/** Many files start with an invisible byte order mark. It is normal there, and nowhere else. */
function withoutStartMark([first, ...others]: CodePiece[]): CodePiece[] {
  return first ? [{ ...first, text: first.text.replace(/^\uFEFF/, '') }, ...others] : [];
}

function Piece({ piece: { text, light, dark } }: { piece: CodePiece }) {
  if (light === undefined && dark === undefined) return <VisibleText text={text} />;
  // Set as style properties, which the page's security policy allows. Style text would be blocked.
  return (
    <span class="piece" style={{ '--light': light ?? 'inherit', '--dark': dark ?? 'inherit' }}>
      <VisibleText text={text} />
    </span>
  );
}

interface GapProps {
  gap: DiffGap;
  columns: number;
  onShow: (from: number, to: number) => void;
}

function GapRow({ gap, columns, onShow }: GapProps) {
  const { from, to, place, canShow, within } = gap;
  const hidden = to - from + 1;
  const show = () => {
    if (hidden <= LINES_PER_CLICK) onShow(from, to);
    // Start with the lines next to the ones that are already visible.
    else if (place === 'start') onShow(to - LINES_PER_CLICK + 1, to);
    else onShow(from, from + LINES_PER_CLICK - 1);
  };
  return (
    <tr class="gap">
      <td colSpan={columns}>
        {canShow ? (
          <button type="button" class="link" onClick={show}>
            Show{' '}
            {hidden <= LINES_PER_CLICK
              ? count(hidden, 'more line')
              : `${LINES_PER_CLICK} more lines`}
            {hidden > LINES_PER_CLICK && ` (${hidden.toLocaleString('en')} hidden)`}
          </button>
        ) : (
          'Lines not shown'
        )}
        {within !== undefined && (
          <span class="within">
            in <code>{within}</code>
          </span>
        )}
      </td>
    </tr>
  );
}
