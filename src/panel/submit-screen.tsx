import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { findMissingText, type Decision } from '../core/pull-request-review/decisions.ts';
import type { PanelMessage, SubmitReadyView, SubmitView } from '../extension/messages.ts';
import { describeLines } from './drafts.tsx';
import { count, ProblemMessage, Warning } from './text.tsx';
import { VisibleText } from './visible-text.tsx';

interface Props {
  submit: SubmitView | undefined;
  /** The overall comment. It is remembered while the panel is hidden. */
  body: string;
  onBodyChange: (body: string) => void;
  /** Step counts, so that the reviewer sees what they have not read. */
  steps: { total: number; notVisited: number };
  uncoveredCount: number;
  hasUnsavedComment: boolean;
  openDrafts: () => void;
  heading: ComponentChildren;
  send: (message: PanelMessage) => void;
}

/** Shows everything that will be posted. Only its button posts, and there is no shortcut for it. */
export function SubmitPage(props: Props) {
  const { submit, body, onBodyChange, heading, send } = props;
  const status = useRef<HTMLDivElement>(null);
  // Opening the page always reads the current state, except while a result is being shown.
  useEffect(() => send({ type: 'openSubmit', isNew: false }), []);
  useEffect(() => {
    if (submit?.state === 'posted') onBodyChange('');
    // After a restart, the text of an attempt that failed is only in its record.
    if (submit?.state === 'ready' && submit.body && body === '') onBodyChange(submit.body);
    // The button that had the focus is gone.
    if (submit?.state === 'sending') status.current?.focus();
  }, [submit]);

  return (
    <>
      {heading}
      <div aria-live="polite" ref={status} tabIndex={-1}>
        <Status submit={submit} send={send} />
      </div>
      {submit?.state === 'ready' && <Ready key={submit.id} {...props} view={submit} />}
    </>
  );
}

function Status({ submit, send }: Pick<Props, 'submit' | 'send'>) {
  const onGitHub = (label: string, isReview: boolean) => (
    <button
      type="button"
      class="secondary"
      onClick={() => send({ type: 'openOnGitHub', ...(isReview && { isReview }) })}
    >
      {label}
    </button>
  );
  switch (submit?.state) {
    case undefined:
    case 'loading':
      return <p class="detail">Asking GitHub for the current state…</p>;
    case 'ready':
      return null;
    case 'sending':
      return <p>Posting your review…</p>;
    case 'failed':
      return (
        <>
          <ProblemMessage problem={submit.problem} send={send} />
          <div class="actions">
            <button type="button" onClick={() => send({ type: 'openSubmit', isNew: false })}>
              Try again
            </button>
          </div>
        </>
      );
    case 'unclear':
      return (
        <>
          <ProblemMessage problem={submit.problem} send={send} />
          <p>Your drafts were kept. Nothing else can be posted until this is known.</p>
          <div class="actions">
            <button
              type="button"
              disabled={submit.isChecking}
              onClick={() => send({ type: 'checkSubmission' })}
            >
              {submit.isChecking ? 'Checking…' : 'Check on GitHub'}
            </button>
            {onGitHub('Open the pull request', false)}
          </div>
        </>
      );
    case 'posted':
      return (
        <>
          <p>
            <strong>Your review was posted.</strong>{' '}
            {!submit.problem && 'Its comments are no longer drafts.'}
          </p>
          {submit.problem && (
            <>
              <ProblemMessage problem={submit.problem} send={send} />
              <p>Some posted comments may still be listed as drafts.</p>
            </>
          )}
          <div class="actions">
            {onGitHub('Open it on GitHub', true)}
            <button
              type="button"
              class="secondary"
              onClick={() => send({ type: 'openSubmit', isNew: true })}
            >
              Write another review
            </button>
          </div>
        </>
      );
  }
}

const DECISIONS: Record<Decision, { label: string; detail: string; button: string }> = {
  comment: {
    label: 'Comment',
    detail: 'Without approving or requesting changes.',
    button: 'Post comments as',
  },
  approve: {
    label: 'Approve',
    detail: 'The changes can be merged.',
    button: 'Approve as',
  },
  'request changes': {
    label: 'Request changes',
    detail: 'Something has to change first.',
    button: 'Request changes as',
  },
};
const STATES = {
  open: undefined,
  draft: 'This pull request is a draft, so its author may still be working on it.',
  closed: 'This pull request is closed. You can still post a review.',
  merged: 'This pull request was already merged. You can still post a review.',
};

function Ready(props: Props & { view: SubmitReadyView }) {
  const { view, body, onBodyChange, steps, uncoveredCount, hasUnsavedComment, send } = props;
  const { drafts, leftOut, account, version, hasNewerVersion, hasPendingReview } = view;
  const [useOlderVersion, setUseOlderVersion] = useState(false);
  // Always chosen by the reviewer, and again for every new view. It is not remembered.
  const [decision, setDecision] = useState<Decision>();
  const missing = decision
    ? findMissingText(decision, body, drafts.length)
    : 'Choose a decision first.';
  const canSubmit =
    missing === undefined && !hasPendingReview && (!hasNewerVersion || useOlderVersion);
  const stateText = STATES[view.pullRequestState];
  return (
    <>
      {view.problem && <ProblemMessage problem={view.problem} send={send} />}
      <dl class="explanation">
        <dt>Pull request</dt>
        <dd>
          <VisibleText text={`${view.pullRequest}: ${view.title}`} />
        </dd>
        <dt>Version</dt>
        <dd>{version}, the one that this walkthrough describes</dd>
        <dt>Account</dt>
        <dd>
          <VisibleText text={account} />
        </dd>
        <dt>Your reading</dt>
        <dd>
          {steps.notVisited === 0
            ? `You opened all of the steps (${steps.total}).`
            : `You have not opened ${steps.notVisited} of ${count(steps.total, 'step')}.`}{' '}
          {uncoveredCount === 0
            ? 'Every change is explained by a step.'
            : `${count(uncoveredCount, 'change')} listed under "Not covered".`}
        </dd>
      </dl>
      {stateText !== undefined && <Warning>{stateText}</Warning>}

      <h2 id="decision">Decision</h2>
      <div role="radiogroup" aria-labelledby="decision">
        {view.decisions.map(({ decision: option, blocked }) => (
          <div key={option}>
            <label>
              <input
                type="radio"
                name="decision"
                value={option}
                checked={decision === option}
                disabled={blocked !== undefined}
                onChange={() => setDecision(option)}
              />{' '}
              <strong>{DECISIONS[option].label}</strong>{' '}
              <span class="detail">{blocked ?? DECISIONS[option].detail}</span>
            </label>
          </div>
        ))}
      </div>

      <h2>
        <label for="overall">Overall comment</label>
      </h2>
      <textarea
        id="overall"
        rows={4}
        value={body}
        aria-describedby="overall-help"
        onInput={(event) => onBodyChange(event.currentTarget.value)}
      />
      <p class="detail" id="overall-help">
        {decision !== undefined && findMissingText(decision, '', drafts.length) !== undefined
          ? 'Needed for this decision.'
          : 'It appears above your comments on lines.'}
      </p>

      <h2>{count(drafts.length, 'comment')} on lines</h2>
      {drafts.map(({ id, location, original, body: text }) => {
        const place = location ?? original;
        return (
          <div class="draft" key={id}>
            <p class="detail">
              <span class="path">
                <VisibleText text={place.path} />
              </span>{' '}
              ({describeLines(place)})
            </p>
            <p class="written">
              <VisibleText text={text} />
            </p>
          </div>
        );
      })}
      {leftOut > 0 && (
        <Warning>
          {count(leftOut, 'draft')} will not be posted, because{' '}
          {leftOut === 1 ? 'its lines are' : 'their lines are'} not in this version.
        </Warning>
      )}
      {hasUnsavedComment && (
        <Warning>
          You are writing a comment that is not saved. It will not be posted unless you save it
          first.
        </Warning>
      )}
      <p>
        <button type="button" class="link" onClick={props.openDrafts}>
          Edit your drafts
        </button>
      </p>

      {hasPendingReview && (
        <Warning>
          You started a review of this pull request on GitHub and did not submit it. GitHub allows
          only one at a time, so submit or discard that one first.
          <div class="actions">
            <button type="button" class="secondary" onClick={() => send({ type: 'openOnGitHub' })}>
              Open the pull request
            </button>
            <button
              type="button"
              class="secondary"
              onClick={() => send({ type: 'openSubmit', isNew: false })}
            >
              Check again
            </button>
          </div>
        </Warning>
      )}
      {hasNewerVersion && (
        <Warning>
          The pull request has newer commits that you have not read here.
          <div>
            <label>
              <input
                type="checkbox"
                checked={useOlderVersion}
                onChange={(event) => setUseOlderVersion(event.currentTarget.checked)}
              />{' '}
              Post my review about version {version} anyway
            </label>
          </div>
        </Warning>
      )}
      <p class="detail">Everyone who can see the pull request will be able to read this.</p>
      {missing !== undefined && (
        <p class="detail" id="missing">
          {missing}
        </p>
      )}
      <div class="actions">
        {/* Not in a form, where Enter in a field would post too. */}
        <button
          type="button"
          disabled={!canSubmit}
          aria-describedby={missing === undefined ? undefined : 'missing'}
          onClick={() =>
            decision &&
            send({
              type: 'submitReview',
              viewId: view.id,
              decision,
              body,
              useOlderVersion,
            })
          }
        >
          {decision ? DECISIONS[decision].button : 'Submit as'} <VisibleText text={account} />
        </button>
      </div>
    </>
  );
}
