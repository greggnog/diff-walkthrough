import { VisibleText } from './visible-text.tsx';
import { PromptChoices } from './prompt-choices.tsx';
import { keptPrompts, type PromptEdits } from './prompt-edits.ts';
import type {
  FileChoice,
  PanelMessage,
  Problem,
  PullRequestView,
  StartView,
} from '../extension/messages.ts';
import { count, ProblemMessage, Warning } from './text.tsx';

/** What the developer has chosen. Kept outside the screen, so it survives hiding the panel. */
export interface StartForm {
  agentId: string;
  excludedPaths: string[];
  note: string;
  /** What the developer changed, by prompt ID. Prompts can arrive after other choices were made. */
  promptEdits: PromptEdits;
  /** Only for pull requests. */
  useTitle: boolean;
  useDescription: boolean;
}

export function initialForm(start: StartView): StartForm {
  const available = start.agents.filter((agent) => !agent.unavailable);
  const usable =
    available.find((agent) => agent.id === start.lastAgentId) ?? available[0] ?? start.agents[0];
  return {
    agentId: usable?.id ?? '',
    excludedPaths: start.files.filter((file) => !file.included).map((file) => file.path),
    note: '',
    promptEdits: {},
    useTitle: true,
    useDescription: true,
  };
}

interface Props {
  start: StartView;
  form: StartForm;
  problem?: Problem | undefined;
  /** True from selecting Start until the first answer. */
  isStarting: boolean;
  /** Drafts of the pull request that were saved earlier. */
  draftCount?: number;
  onChange: (form: StartForm) => void;
  send: (message: PanelMessage) => void;
  onStart: () => void;
}

const KIND_LABELS: Record<FileChoice['kind'], string> = {
  added: 'new',
  modified: 'changed',
  deleted: 'deleted',
  renamed: 'renamed',
  binary: 'binary',
  submodule: 'submodule',
};

export function StartScreen(props: Props) {
  const { start, form, problem, isStarting, draftCount = 0, onChange, send, onStart } = props;
  const agent = start.agents.find(({ id }) => id === form.agentId);
  const included = start.files.filter((file) => !form.excludedPaths.includes(file.path));
  const lines = included.reduce((total, file) => total + file.changedLines, 0);
  const { pullRequest } = start;
  const background = [
    form.note,
    pullRequest && form.useTitle ? pullRequest.title : '',
    pullRequest && form.useDescription ? pullRequest.description : '',
    ...keptPrompts(start.prompts, form.promptEdits).map((p) => p.text),
  ];
  const otherTokens = start.baseTokens + Math.ceil(background.join('').length / 3);
  const tokens = included.reduce((total, file) => total + file.tokens, otherTokens);
  const tooManyLines = lines > start.maxChangedLines;
  const tooManyTokens = agent !== undefined && tokens > agent.tokenLimit;
  const canStart =
    !isStarting && lines > 0 && !tooManyLines && !tooManyTokens && agent && !agent.unavailable;

  const toggle = (path: string, include: boolean) => {
    const others = form.excludedPaths.filter((excluded) => excluded !== path);
    onChange({ ...form, excludedPaths: include ? others : [...others, path] });
  };

  return (
    <main class="start">
      <h1>
        <VisibleText text={start.title} />
      </h1>
      {pullRequest ? (
        <PullRequestDetails
          pullRequest={pullRequest}
          form={form}
          isStarting={isStarting}
          onChange={onChange}
          send={send}
        />
      ) : (
        <p>
          <VisibleText text={start.details} />
        </p>
      )}
      {draftCount > 0 && (
        <p>
          You have {count(draftCount, 'draft comment')} on this pull request, not posted yet. You
          can continue with {draftCount === 1 ? 'it' : 'them'} after you start.
        </p>
      )}
      <p>Choose what to include, then start. Nothing is sent before you select Start.</p>
      {problem && <ProblemMessage problem={problem} />}

      <section>
        <h2 id="agent-heading">Agent</h2>
        {start.agents.every(({ unavailable }) => unavailable) && (
          <ProblemMessage
            problem={{
              message: 'No agent is available.',
              whatToDo:
                'Install Claude Code and sign in, or set up a model in VS Code, for example by signing in to Copilot. Models in VS Code appear here once they are ready.',
            }}
          />
        )}
        <div role="radiogroup" aria-labelledby="agent-heading">
          {start.agents.map(({ id, label, unavailable }) => (
            <label key={id} class="choice">
              <input
                type="radio"
                name="agent"
                checked={id === form.agentId}
                disabled={isStarting || unavailable !== undefined}
                onChange={() => onChange({ ...form, agentId: id })}
              />
              <span>
                {label}
                {unavailable && (
                  <span class="detail">
                    {' '}
                    <VisibleText text={`${unavailable.message} ${unavailable.whatToDo}`} />
                  </span>
                )}
              </span>
            </label>
          ))}
        </div>
        <p class="detail">
          The files you include are sent to this agent. It can also look up related unchanged code
          in {pullRequest ? 'the repository of the pull request' : 'this repository'}. It cannot
          read files that Git ignores, files you leave out, or anything outside the repository.
          {pullRequest && ' Comments on the pull request are not sent.'}
        </p>
      </section>

      <section>
        <h2 id="files-heading">Files</h2>
        <ul class="files" aria-labelledby="files-heading">
          {start.files.map((file) => (
            <li key={file.path}>
              <label class="choice">
                <input
                  type="checkbox"
                  checked={!form.excludedPaths.includes(file.path)}
                  disabled={isStarting || !file.canInclude}
                  onChange={(event) => toggle(file.path, event.currentTarget.checked)}
                />
                <span>
                  <span class="path">
                    <VisibleText
                      text={file.kind === 'renamed' ? `${file.oldPath} → ${file.path}` : file.path}
                    />
                  </span>
                  <span class="detail"> {describeFile(file)}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
        <p class="size" role="status">
          {count(lines, 'changed line')} of {start.maxChangedLines.toLocaleString('en')} allowed,
          about {count(tokens, 'token')}
          {agent && ` of ${agent.tokenLimit.toLocaleString('en')} for ${agent.label}`}.
        </p>
        {(tooManyLines || tooManyTokens) && (
          <ProblemMessage
            problem={{
              message: 'This is too large to send.',
              whatToDo: 'Leave out some files to continue.',
            }}
          />
        )}
        {lines === 0 && <p class="detail">Include at least one file that has changed lines.</p>}
      </section>

      <PromptChoices
        prompts={start.prompts}
        edits={form.promptEdits}
        agent={agent?.label ?? 'the agent'}
        disabled={isStarting}
        onChange={(promptEdits) => onChange({ ...form, promptEdits })}
      />

      <section>
        <h2>
          <label for="note">Background (optional)</label>
        </h2>
        <p class="detail" id="note-help">
          Why the change was made. For example, paste the prompt that you gave to an AI tool, or a
          ticket.
        </p>
        <textarea
          id="note"
          rows={4}
          aria-describedby="note-help"
          disabled={isStarting}
          value={form.note}
          onInput={(event) => onChange({ ...form, note: event.currentTarget.value })}
        />
      </section>

      <div class="actions">
        <button type="button" disabled={!canStart} onClick={onStart}>
          {isStarting
            ? 'Starting…'
            : pullRequest?.hasNewerVersion
              ? 'Start with this version'
              : 'Start'}
        </button>
        <button type="button" class="secondary" onClick={() => send({ type: 'cancel' })}>
          Cancel
        </button>
      </div>
    </main>
  );
}

interface PullRequestProps extends Pick<Props, 'form' | 'isStarting' | 'onChange' | 'send'> {
  pullRequest: PullRequestView;
}

/** Everything here was written by others, so it is shown as plain text. */
function PullRequestDetails({ pullRequest, form, isStarting, onChange, send }: PullRequestProps) {
  const { title, description, author, state, baseBranch, headBranch, version } = pullRequest;
  const { totals, differentTotals, missingCommitMessages, hasNewerVersion } = pullRequest;
  return (
    <>
      <p class="purpose">
        <strong>
          <VisibleText text={title} />
        </strong>{' '}
        <span class="badge">{state}</span>
      </p>
      <p class="detail">
        By <VisibleText text={author === '' ? 'a deleted account' : author} />, from{' '}
        <span class="path">
          <VisibleText text={headBranch} />
        </span>{' '}
        into{' '}
        <span class="path">
          <VisibleText text={baseBranch} />
        </span>
        . Version <span class="path">{version}</span>.{' '}
        <button type="button" class="link" onClick={() => send({ type: 'openOnGitHub' })}>
          Open on GitHub
        </button>
      </p>
      {hasNewerVersion && (
        <Warning>
          New commits were added after this version was read. Nothing has been sent yet.
          <div>
            <button type="button" class="link" onClick={() => send({ type: 'createNew' })}>
              Use the newest version
            </button>
          </div>
        </Warning>
      )}
      {differentTotals && (
        <Warning>
          This does not match GitHub, so some changes may be missing or extra. GitHub counts{' '}
          {describeTotals(totals)}. This walkthrough has {describeTotals(differentTotals)}.
        </Warning>
      )}
      {missingCommitMessages > 0 && (
        <Warning>
          GitHub did not provide {count(missingCommitMessages, 'commit message')}, so the agent will
          not see {missingCommitMessages === 1 ? 'it' : 'them'}. All changes are included.
        </Warning>
      )}
      <section>
        <h2 id="description-heading">Description</h2>
        {description.trim() === '' ? (
          <p class="detail">There is no description.</p>
        ) : (
          <div
            class="description written"
            tabIndex={0}
            role="group"
            aria-labelledby="description-heading"
          >
            <VisibleText text={description} />
          </div>
        )}
        <label class="choice">
          <input
            type="checkbox"
            checked={form.useTitle}
            disabled={isStarting}
            onChange={(event) => onChange({ ...form, useTitle: event.currentTarget.checked })}
          />
          <span>Send the title to the agent</span>
        </label>
        {description.trim() !== '' && (
          <label class="choice">
            <input
              type="checkbox"
              checked={form.useDescription}
              disabled={isStarting}
              onChange={(event) =>
                onChange({ ...form, useDescription: event.currentTarget.checked })
              }
            />
            <span>Send the description to the agent</span>
          </label>
        )}
      </section>
    </>
  );
}

function describeTotals({ files, addedLines, removedLines }: PullRequestView['totals']): string {
  return `${count(files, 'file')}, ${count(addedLines, 'added line')}, and ${count(removedLines, 'removed line')}`;
}

function describeFile({ kind, changedLines, reason }: FileChoice): string {
  const parts: string[] = [KIND_LABELS[kind]];
  if (changedLines > 0) parts.push(count(changedLines, 'line'));
  if (reason !== undefined && reason !== kind) parts.push(reason);
  return parts.join(', ');
}
