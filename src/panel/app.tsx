import { useEffect, useState } from 'preact/hooks';
import type {
  CommentsView,
  DraftsView,
  ExtensionMessage,
  FileView,
  PanelMessage,
  Problem,
  StartView,
  SubmitView,
  WalkthroughView,
} from '../extension/messages.ts';
import type { DraftResult, EditorState } from './drafting.ts';
import { keptPrompts } from './prompt-edits.ts';
import { initialForm, StartScreen, type StartForm } from './start-screen.tsx';
import { OVERVIEW, WalkthroughScreen } from './walkthrough-screen.tsx';

/** What the panel itself remembers while it is hidden. Everything else is sent again by the extension. */
export interface SavedState {
  form?: StartForm;
  current?: string;
  /** Text of a comment that is not a draft yet. */
  editor?: EditorState | undefined;
  /** The overall comment of a review that is not posted yet. */
  overallComment?: string;
}

export interface Host {
  send: (message: PanelMessage) => void;
  load: () => SavedState | undefined;
  save: (state: SavedState) => void;
}

interface State {
  start?: StartView | undefined;
  walkthrough?: WalkthroughView;
  problem?: Problem | undefined;
  isStarting: boolean;
  /** Can arrive before or after the walkthrough. */
  comments?: CommentsView;
  drafts?: DraftsView;
  draftResult?: DraftResult;
  uncoveredFiles?: FileView[];
  submit?: SubmitView;
}

export function update(state: State, message: ExtensionMessage): State {
  const { walkthrough } = state;
  switch (message.type) {
    case 'showStart':
      // Also sent when the list of agents changes, which must not hide a problem.
      return {
        ...state,
        start: message.start,
        // The developer has to choose a version before it can start.
        isStarting: state.isStarting && !message.start.pullRequest?.hasNewerVersion,
      };
    case 'showWalkthrough':
      return {
        ...state,
        start: undefined,
        walkthrough: message.walkthrough,
        problem: message.walkthrough.problem,
        isStarting: false,
      };
    case 'showError':
      return { ...state, problem: message.problem, isStarting: false };
    case 'stepChanged': {
      if (!walkthrough) return state;
      const { step } = message;
      const steps = walkthrough.steps.map((old) => (old.step.id === step.step.id ? step : old));
      return { ...state, walkthrough: { ...walkthrough, steps } };
    }
    case 'stateChanged': {
      if (!walkthrough) return state;
      const { state: progress, visited, uncovered, isSaved } = message;
      return {
        ...state,
        walkthrough: { ...walkthrough, state: progress, visited, uncovered, isSaved },
      };
    }
    case 'lookedUp':
      if (!walkthrough) return state;
      return { ...state, walkthrough: { ...walkthrough, lastLookup: message.lookup } };
    case 'outdated':
      if (!walkthrough) return state;
      return { ...state, walkthrough: { ...walkthrough, outdated: message.outdated } };
    case 'newCommits':
      if (!walkthrough) return state;
      return { ...state, walkthrough: { ...walkthrough, newCommits: message.newCommits } };
    case 'comments':
      return { ...state, comments: message.comments };
    case 'drafts': {
      const { drafts, unreadable } = message;
      return { ...state, drafts: { drafts, unreadable } };
    }
    case 'draftSaved':
      return { ...state, draftResult: message };
    case 'showSubmit':
      return { ...state, submit: message.submit };
    case 'uncoveredFile': {
      const others = (state.uncoveredFiles ?? []).filter(({ path }) => path !== message.file.path);
      return { ...state, uncoveredFiles: [...others, message.file] };
    }
  }
}

export function App({ host }: { host: Host }) {
  const [state, setState] = useState<State>({ isStarting: false });
  const [saved, setSaved] = useState<SavedState>(() => host.load() ?? {});
  const { start, walkthrough, problem, isStarting, comments } = state;
  const { drafts, draftResult, uncoveredFiles, submit } = state;

  useEffect(() => {
    const onMessage = ({ data }: MessageEvent<ExtensionMessage>) =>
      setState((old) => update(old, data));
    window.addEventListener('message', onMessage);
    host.send({ type: 'ready' });
    return () => window.removeEventListener('message', onMessage);
  }, []);
  useEffect(() => host.save(saved), [saved]);

  if (walkthrough) {
    return (
      <WalkthroughScreen
        walkthrough={walkthrough}
        comments={comments}
        drafts={drafts}
        draftResult={draftResult}
        editor={saved.editor}
        onEdit={(editor) => setSaved((old) => ({ ...old, editor }))}
        uncoveredFiles={uncoveredFiles}
        submit={submit}
        overallComment={saved.overallComment ?? ''}
        onOverallCommentChange={(overallComment) => setSaved((old) => ({ ...old, overallComment }))}
        problem={problem}
        current={saved.current ?? walkthrough.current ?? OVERVIEW}
        onMove={(current) => setSaved((old) => ({ ...old, current }))}
        send={host.send}
      />
    );
  }
  if (start) {
    const form = saved.form ?? initialForm(start);
    return (
      <StartScreen
        start={start}
        form={form}
        problem={problem}
        draftCount={drafts?.drafts.length ?? 0}
        isStarting={isStarting}
        onChange={(changed) => setSaved((old) => ({ ...old, form: changed }))}
        send={host.send}
        onStart={() => {
          setState((old) => ({ ...old, problem: undefined, isStarting: true }));
          const { promptEdits, useTitle, useDescription, ...choices } = form;
          const { pullRequest } = start;
          const prompts = keptPrompts(start.prompts, promptEdits);
          host.send({
            type: 'start',
            ...choices,
            prompts,
            ...(pullRequest && {
              pullRequest: {
                useTitle,
                useDescription,
                useOlderVersion: pullRequest.hasNewerVersion,
              },
            }),
          });
        }}
      />
    );
  }
  return <p class="detail">Loading…</p>;
}
