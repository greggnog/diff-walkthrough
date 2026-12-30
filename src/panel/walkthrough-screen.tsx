import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { Step } from '../core/walkthrough/model.ts';
import type { ExistingThread } from '../github/threads.ts';
import type {
  CommentsView,
  DraftsView,
  FileView,
  PanelMessage,
  Problem,
  StepView,
  SubmitView,
  UncoveredView,
  WalkthroughView,
} from '../extension/messages.ts';
import { UNCOVERED } from '../extension/pages.ts';
import { CommentsPage, findOthers } from './comments.tsx';
import {
  placeOf,
  sectionOf,
  useDrafting,
  type Drafting,
  type DraftResult,
  type EditorState,
} from './drafting.ts';
import { DraftsPage } from './drafts.tsx';
import { DiffView, type DiffMode } from './diff-view.tsx';
import { useStepKeys } from './keyboard.ts';
import { SubmitPage } from './submit-screen.tsx';
import { AgentText, count, ProblemMessage, Warning } from './text.tsx';
import { VisibleText } from './visible-text.tsx';

/** The part of the walkthrough that is open: a step ID, or one of these pages. */
export const OVERVIEW = ':overview';
/** These are only for pull requests. */
export const COMMENTS = ':comments';
export const DRAFTS = ':drafts';
export const SUBMIT = ':submit';

interface Props {
  walkthrough: WalkthroughView;
  comments?: CommentsView | undefined;
  /** Only for pull requests. */
  drafts?: DraftsView | undefined;
  draftResult?: DraftResult | undefined;
  editor?: EditorState | undefined;
  onEdit: (editor: EditorState | undefined) => void;
  /** Files that were opened from the list of uncovered changes. */
  uncoveredFiles?: FileView[] | undefined;
  submit?: SubmitView | undefined;
  overallComment: string;
  onOverallCommentChange: (body: string) => void;
  problem?: Problem | undefined;
  current: string;
  onMove: (page: string) => void;
  send: (message: PanelMessage) => void;
}

export function WalkthroughScreen(props: Props) {
  const { walkthrough, comments, problem, current, onMove, send } = props;
  const { title, agent, steps, uncovered, state, visited, outdated, newCommits } = walkthrough;
  const threads = comments?.state === 'loaded' ? comments.threads : [];
  const others = findOthers(
    threads,
    steps.flatMap(({ files }) => files ?? []),
  );
  const isRunning = state !== 'complete' && state !== 'incomplete';
  const pages = [OVERVIEW, ...steps.map(({ step }) => step.id), UNCOVERED];
  if (comments) pages.push(COMMENTS);
  if (props.drafts) pages.push(DRAFTS, SUBMIT);
  const page = pages.includes(current) ? current : OVERVIEW;
  const position = pages.indexOf(page);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);

  const open = (target: string) => {
    moved.current = true;
    onMove(target);
  };
  const writer = useDrafting({
    view: props.drafts ?? { drafts: [], unreadable: 0 },
    editor: props.editor,
    setEditor: props.onEdit,
    result: props.draftResult,
    send,
    onMove: open,
  });
  const drafting = props.drafts && writer;
  const move = useCallback(
    (offset: 1 | -1) => {
      const target = pages[position + offset];
      if (target !== undefined) open(target);
    },
    [pages.join('\n'), position],
  );
  useStepKeys(move);

  useEffect(() => {
    if (steps.some(({ step }) => step.id === page)) send({ type: 'visitStep', stepId: page });
    // Only follow the developer. Opening the panel must not take the focus from elsewhere.
    if (!moved.current) return;
    moved.current = false;
    window.scrollTo(0, 0);
    heading.current?.focus();
  }, [page]);

  const step = steps.find((view) => view.step.id === page);
  return (
    <div class="walkthrough">
      <nav aria-label="Steps">
        <p class="title">
          <VisibleText text={title} />
        </p>
        <ol>
          <li>
            <NavButton isCurrent={page === OVERVIEW} onClick={() => open(OVERVIEW)}>
              Overview
            </NavButton>
          </li>
          {steps.map((view, index) => (
            <li key={view.step.id}>
              <NavButton isCurrent={page === view.step.id} onClick={() => open(view.step.id)}>
                <span class="step-number">{index + 1}.</span> <AgentText text={view.step.title} />
                <StepMarks
                  status={view.step.status}
                  isRunning={isRunning}
                  isVisited={visited.includes(view.step.id)}
                  isOutdated={outdated.steps.includes(view.step.id)}
                />
              </NavButton>
            </li>
          ))}
          <li>
            <NavButton isCurrent={page === UNCOVERED} onClick={() => open(UNCOVERED)}>
              Not covered <span class="detail">({uncovered.length})</span>
            </NavButton>
          </li>
          {comments && (
            <li>
              <NavButton isCurrent={page === COMMENTS} onClick={() => open(COMMENTS)}>
                Other comments{' '}
                <span class="detail">
                  (
                  {comments.state === 'loaded'
                    ? others.length
                    : comments.state === 'loading'
                      ? 'loading…'
                      : 'not loaded'}
                  )
                </span>
              </NavButton>
            </li>
          )}
          {drafting && (
            <>
              <li>
                <NavButton isCurrent={page === DRAFTS} onClick={() => open(DRAFTS)}>
                  Your drafts <span class="detail">({drafting.view.drafts.length})</span>
                </NavButton>
              </li>
              <li>
                <NavButton isCurrent={page === SUBMIT} onClick={() => open(SUBMIT)}>
                  Submit review
                </NavButton>
              </li>
            </>
          )}
        </ol>
        <Progress walkthrough={walkthrough} isRunning={isRunning} send={send} />
      </nav>

      <main>
        {problem && <ProblemMessage problem={problem} />}
        {state === 'incomplete' && (
          <Warning>
            This walkthrough is incomplete. Steps that were finished can still be read. The other
            changes are listed under "Not covered".
          </Warning>
        )}
        {outdated.walkthrough && (
          <Warning>
            The code has changed since this walkthrough was started.{' '}
            {outdated.steps.length > 0
              ? `${count(outdated.steps.length, 'step')} marked "out of date" no longer ${outdated.steps.length === 1 ? 'matches' : 'match'} it.`
              : 'The steps still match, but newer changes are not included.'}
            {!isRunning && (
              <div>
                <button type="button" class="link" onClick={() => send({ type: 'createNew' })}>
                  Create a new walkthrough
                </button>
              </div>
            )}
          </Warning>
        )}

        {newCommits === 'found' && (
          <Warning>
            The pull request has newer commits, which this walkthrough does not describe.
            {!isRunning && (
              <div>
                <button type="button" class="link" onClick={() => send({ type: 'createNew' })}>
                  Create a new walkthrough
                </button>
              </div>
            )}
          </Warning>
        )}
        {newCommits === 'unknown' && (
          <p class="detail">
            GitHub could not be reached, so there may be newer commits than this walkthrough
            describes.
          </p>
        )}

        {drafting?.editor && drafting.editor.page !== page && (
          <Warning>
            {drafting.editor.isMoving
              ? 'Select the number of a line to put your comment there.'
              : 'You are writing a comment that is not saved.'}
            <div>
              <button
                type="button"
                class="link"
                onClick={() =>
                  open(pages.includes(drafting.editor!.page) ? drafting.editor!.page : DRAFTS)
                }
              >
                Return to your comment
              </button>
            </div>
          </Warning>
        )}

        {page === OVERVIEW && (
          <Overview walkthrough={walkthrough} agent={agent} headingRef={heading} send={send} />
        )}
        {page === UNCOVERED && (
          <Uncovered
            uncovered={uncovered}
            files={props.uncoveredFiles ?? []}
            threads={threads}
            drafting={drafting}
            state={state}
            headingRef={heading}
            send={send}
          />
        )}
        {page === COMMENTS && comments && (
          <CommentsPage
            comments={comments}
            others={others}
            send={send}
            heading={
              <h1 ref={heading} tabIndex={-1}>
                Other comments
              </h1>
            }
          />
        )}
        {page === DRAFTS && drafting && (
          <DraftsPage
            page={page}
            drafting={drafting}
            heading={
              <h1 ref={heading} tabIndex={-1}>
                Your drafts
              </h1>
            }
          />
        )}
        {page === SUBMIT && drafting && (
          <SubmitPage
            submit={props.submit}
            body={props.overallComment}
            onBodyChange={props.onOverallCommentChange}
            steps={{
              total: steps.length,
              notVisited: steps.filter(({ step: { id } }) => !visited.includes(id)).length,
            }}
            uncoveredCount={uncovered.length}
            hasUnsavedComment={drafting.editor !== undefined}
            openDrafts={() => open(DRAFTS)}
            send={send}
            heading={
              <h1 ref={heading} tabIndex={-1}>
                Submit review
              </h1>
            }
          />
        )}
        {step && (
          <StepPage
            key={step.step.id}
            view={step}
            threads={threads}
            drafting={drafting}
            position={`Step ${position} of ${steps.length}`}
            isRunning={isRunning}
            isOutdated={outdated.steps.includes(step.step.id)}
            headingRef={heading}
            send={send}
          />
        )}

        <div class="actions">
          <button
            type="button"
            class="secondary"
            disabled={position === 0}
            onClick={() => move(-1)}
          >
            Previous
          </button>
          <button type="button" disabled={position === pages.length - 1} onClick={() => move(1)}>
            Next
          </button>
        </div>
      </main>
      <Announcer walkthrough={walkthrough} />
    </div>
  );
}

interface NavButtonProps {
  isCurrent: boolean;
  onClick: () => void;
  children: preact.ComponentChildren;
}

function NavButton({ isCurrent, onClick, children }: NavButtonProps) {
  return (
    <button
      type="button"
      class="nav"
      aria-current={isCurrent ? 'step' : undefined}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

interface StepMarksProps {
  status: Step['status'];
  isRunning: boolean;
  isVisited: boolean;
  isOutdated: boolean;
}

function StepMarks({ status, isRunning, isVisited, isOutdated }: StepMarksProps) {
  const marks = [
    status === 'pending' && (isRunning ? 'writing…' : 'not finished'),
    status === 'failed' && 'not explained',
    isOutdated && 'out of date',
    isVisited && 'visited',
  ].filter((mark) => mark !== false);
  return marks.length > 0 ? <span class="detail"> ({marks.join(', ')})</span> : null;
}

interface ProgressProps {
  walkthrough: WalkthroughView;
  isRunning: boolean;
  send: Props['send'];
}

function Progress({ walkthrough: { steps, overview, agent }, isRunning, send }: ProgressProps) {
  if (!isRunning) return null;
  const done = steps.filter(({ step }) => step.status !== 'pending').length;
  return (
    <div class="progress">
      <p>
        {overview
          ? `Unfinished: ${done} of ${count(steps.length, 'step')} ready`
          : `${agent} is reading the changes…`}
      </p>
      <progress aria-label="Progress" {...(overview ? { value: done, max: steps.length } : {})} />
      <button type="button" class="secondary" onClick={() => send({ type: 'cancel' })}>
        Stop
      </button>
    </div>
  );
}

type HeadingRef = preact.RefObject<HTMLHeadingElement | null>;

interface OverviewProps {
  walkthrough: WalkthroughView;
  agent: string;
  headingRef: HeadingRef;
  send: Props['send'];
}

function Overview({ walkthrough, agent, headingRef, send }: OverviewProps) {
  const { details, overview, files, state, isSaved } = walkthrough;
  return (
    <>
      <h1 ref={headingRef} tabIndex={-1}>
        Overview
      </h1>
      <p class="detail">
        <VisibleText text={details} />
      </p>
      {overview ? (
        <>
          <p class="purpose">
            <AgentText text={overview.purpose} />
          </p>
          <h2>Order of the steps</h2>
          <p>
            <AgentText text={overview.orderReason} />
          </p>
        </>
      ) : (
        <p>
          {state === 'incomplete'
            ? 'There is no overview, because the walkthrough stopped before it was written.'
            : 'The overview and the list of steps appear here first. You can then read each step as it is finished.'}
        </p>
      )}
      <h2>Files</h2>
      <ul class="files">
        {files.map(({ path, oldPath, kind }) => (
          <li key={path}>
            <span class="path">
              <VisibleText text={kind === 'renamed' ? `${oldPath} → ${path}` : path} />
            </span>
            <span class="detail"> {kind}</span>
          </li>
        ))}
      </ul>
      <p class="detail">
        Written by {agent}. It explains the changes, and can be wrong. Whether they are good is for
        you to decide.
      </p>
      {isSaved && (
        <>
          <h2>Saved on this computer</h2>
          <p>
            You can close this tab and continue later with the command{' '}
            <strong>Open a Saved Walkthrough</strong>. The saved file contains the explanations and
            the code of the files you included, with any background and prompts you added.
          </p>
          <button
            type="button"
            class="secondary"
            onClick={() => send({ type: 'deleteWalkthrough' })}
          >
            Delete this walkthrough
          </button>
        </>
      )}
    </>
  );
}

interface UncoveredProps {
  uncovered: UncoveredView[];
  files: FileView[];
  threads: ExistingThread[];
  drafting: Drafting | undefined;
  state: WalkthroughView['state'];
  headingRef: HeadingRef;
  send: Props['send'];
}

function Uncovered(props: UncoveredProps) {
  const { uncovered, files, threads, drafting, state, headingRef, send } = props;
  // The files that were open are not remembered while the panel is hidden, but an unsaved comment is.
  const { editor } = drafting ?? {};
  const wanted = editor?.page === UNCOVERED ? editor.location?.path : undefined;
  useEffect(() => {
    if (wanted !== undefined) send({ type: 'showUncovered', path: wanted });
  }, [wanted]);
  const paths = new Set(uncovered.map(({ path }) => path));
  const isEnded = state === 'complete' || state === 'incomplete';
  return (
    <>
      <h1 ref={headingRef} tabIndex={-1}>
        Not covered
      </h1>
      <p>
        {uncovered.length > 0
          ? 'No step explains these changes, so review them yourself.'
          : state === 'complete'
            ? 'Every change is explained by a step.'
            : 'Nothing is listed yet.'}
        {!isEnded && ' This list can still grow until the walkthrough is finished.'}
      </p>
      <ul class="files">
        {uncovered.map(({ path, reason, changedLines, canShow }) => (
          <li key={`${path}-${reason}`}>
            <span class="path">
              <VisibleText text={path} />
            </span>
            <span class="detail">
              {' '}
              {changedLines > 0 && `${count(changedLines, 'line')}, `}
              {reason}
            </span>
            {canShow && !files.some((file) => file.path === path) && (
              <>
                {' '}
                <button
                  type="button"
                  class="link"
                  aria-label={`Show the code of ${path}`}
                  onClick={() => send({ type: 'showUncovered', path })}
                >
                  Show code
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      {files.length > 0 && drafting && <CommentHint />}
      {files
        .filter(({ path }) => paths.has(path))
        .map((file) => (
          <DiffView
            key={file.path}
            page={UNCOVERED}
            file={file}
            threads={threads}
            mode="changes"
            drafting={drafting}
            onShowMore={(path, from, to) =>
              send({ type: 'showMoreLines', stepId: UNCOVERED, path, from, to })
            }
            onOpen={(path, target) =>
              send({ type: 'openInEditor', stepId: UNCOVERED, path, target })
            }
          />
        ))}
    </>
  );
}

interface StepPageProps {
  view: StepView;
  threads: ExistingThread[];
  drafting: Drafting | undefined;
  position: string;
  isRunning: boolean;
  isOutdated: boolean;
  headingRef: HeadingRef;
  send: Props['send'];
}

function StepPage(props: StepPageProps) {
  const { view, threads, drafting, position, isRunning, isOutdated, headingRef, send } = props;
  const { step, files } = view;
  const [mode, setMode] = useState<DiffMode>('changes');
  // Without removed lines, or without a result, both views would show the same thing.
  const canSwitch =
    files !== undefined && files.some((file) => file.adds) && files.some((file) => file.removes);

  // A comment on a removed line would be hidden with it.
  const { editor } = drafting ?? {};
  const needsChanges = editor?.page === step.id && editor.location?.side === 'before';
  const shown = canSwitch && !needsChanges ? mode : 'changes';
  const suggest = drafting && files && findSuggestion(files);

  return (
    <article>
      <p class="detail">{position}</p>
      <h1 ref={headingRef} tabIndex={-1}>
        <AgentText text={step.title} />
        {isOutdated && <span class="badge">Out of date</span>}
      </h1>
      {step.status === 'ready' && (
        <Explanation
          step={step}
          {...(suggest && {
            onComment: (text: string) => drafting.suggest(step.id, suggest, text),
          })}
        />
      )}
      {step.status === 'pending' && (
        <p class="detail">
          {isRunning
            ? 'The explanation is still being written. This is the code it will cover.'
            : 'The explanation was not finished. This is the code it would have covered.'}
        </p>
      )}
      {step.status === 'failed' && (
        <Warning>
          This step could not be explained, so its changes are listed as not covered. This is its
          code.
        </Warning>
      )}

      {canSwitch && (
        <div class="switch" role="group" aria-label="Code to show">
          {(['changes', 'result'] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={shown === option}
              disabled={needsChanges}
              onClick={() => setMode(option)}
            >
              {option === 'changes' ? 'Changes' : 'Result'}
            </button>
          ))}
        </div>
      )}
      {files && drafting && <CommentHint />}
      {files ? (
        files.map((file) => (
          <DiffView
            key={file.path}
            page={step.id}
            file={file}
            threads={threads}
            mode={shown}
            drafting={drafting}
            onShowMore={(path, from, to) =>
              send({ type: 'showMoreLines', stepId: step.id, path, from, to })
            }
            onOpen={(path, target) => send({ type: 'openInEditor', stepId: step.id, path, target })}
          />
        ))
      ) : (
        <p class="detail">Preparing the code…</p>
      )}
    </article>
  );
}

function CommentHint() {
  return (
    <p class="detail">
      Select a line number to comment on it. To include more lines, hold <strong>Shift</strong> and
      select another line number.
    </p>
  );
}

/** Where a comment about the whole step starts: its first changed line. The reviewer can choose another. */
function findSuggestion(files: FileView[]) {
  for (const file of files) {
    for (const row of file.rows) {
      if (row.type !== 'added' && row.type !== 'removed') continue;
      const { side, line } = placeOf(row);
      if (sectionOf(file, { side, line })) return { path: file.path, side, startLine: line, line };
    }
  }
  return undefined;
}

interface ExplanationProps {
  step: Extract<Step, { status: 'ready' }>;
  /** Fills in a comment with a point. Only for pull requests. */
  onComment?: (text: string) => void;
}

function Explanation({ step, onComment }: ExplanationProps) {
  const { before, after, why, doubleCheck, complexity, architecture } = step;
  return (
    <>
      <dl class="explanation">
        <dt>Before</dt>
        <dd>{before === null ? 'There was no previous behavior.' : <AgentText text={before} />}</dd>
        <dt>Now</dt>
        <dd>
          <AgentText text={after} />
        </dd>
        <dt>Why</dt>
        <dd>
          <AgentText text={why.text} /> <Source source={why.source} />
        </dd>
        {doubleCheck.length > 0 && (
          <>
            <dt>Double-check</dt>
            <dd>
              <ul>
                {doubleCheck.map((item, index) => (
                  <li key={index}>
                    <AgentText text={item} />
                    {onComment && (
                      <>
                        {' '}
                        <button
                          type="button"
                          class="link"
                          aria-label={`Comment on this: ${item}`}
                          onClick={() => onComment(item)}
                        >
                          Comment on this
                        </button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </dd>
          </>
        )}
      </dl>
      {complexity !== undefined && <Note title="Complexity" text={complexity} />}
      {architecture !== undefined && <Note title="Architecture" text={architecture} />}
    </>
  );
}

function Note({ title, text }: { title: string; text: string }) {
  return (
    <details>
      <summary>{title}</summary>
      <p>
        <AgentText text={text} />
      </p>
    </details>
  );
}

function Source({ source }: { source: Extract<Step, { status: 'ready' }>['why']['source'] }) {
  if (source.kind === 'inferred') return <span class="badge">Inferred</span>;
  const names = {
    commit: `commit ${source.location.slice(0, 7)}`,
    comment: `a comment in ${source.location}`,
    document: source.location,
    note: 'your background note',
    prompt: 'your prompt',
    'pull request': `the pull request's ${source.location}`,
  };
  return (
    <span class="source">
      From <VisibleText text={names[source.kind]} />: “<VisibleText text={source.quote} />”
    </span>
  );
}

/** Tells screen readers about progress without moving the focus. */
function Announcer({ walkthrough: { steps, overview, state } }: { walkthrough: WalkthroughView }) {
  const settled = steps.filter(({ step }) => step.status !== 'pending');
  const known = useRef(new Set(settled.map(({ step }) => step.id)));
  const [text, setText] = useState('');

  useEffect(() => {
    const news = settled.filter(({ step }) => !known.current.has(step.id));
    for (const { step } of news) known.current.add(step.id);
    if (state === 'complete') setText('The walkthrough is complete.');
    else if (state === 'incomplete') setText('The walkthrough stopped before it was complete.');
    else if (news.length > 0) {
      setText(`Finished: ${news.map(({ step }) => step.title).join(', ')}`);
    } else if (overview && settled.length === 0) {
      setText(`The overview is ready, with ${count(steps.length, 'step')}.`);
    }
  }, [settled.length, state, overview !== undefined]);

  return (
    <div class="hidden" aria-live="polite">
      <AgentText text={text} />
    </div>
  );
}
