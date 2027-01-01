import type { ComponentChildren } from 'preact';
import type { PanelMessage, Problem } from '../extension/messages.ts';
import { VisibleText } from './visible-text.tsx';

/** Shows text from the agent as plain text, with `code` in backticks as the only formatting. */
export function AgentText({ text }: { text: string }) {
  return (
    <>
      {text.split(/(`[^`]+`)/).map((part, index) =>
        index % 2 === 1 ? (
          <code key={index}>
            <VisibleText text={part.slice(1, -1)} />
          </code>
        ) : (
          <VisibleText key={index} text={part} />
        ),
      )}
    </>
  );
}

interface ProblemProps {
  problem: Problem;
  /** Needed for problems that can have a button. */
  send?: (message: PanelMessage) => void;
  /** Other buttons that help with the problem. */
  children?: ComponentChildren;
}

export function ProblemMessage({ problem, send, children }: ProblemProps) {
  const { solution } = problem;
  return (
    <div class="message error" role="alert">
      <strong>
        <VisibleText text={problem.message} />
      </strong>{' '}
      <VisibleText text={problem.whatToDo} />
      {solution && send && (
        <div class="actions">
          {solution.kind === 'sign in' ? (
            <button type="button" onClick={() => send({ type: 'signIn' })}>
              Sign in to GitHub
            </button>
          ) : (
            <button
              type="button"
              onClick={() => send({ type: 'approveSignIn', url: solution.url })}
            >
              Approve on GitHub
            </button>
          )}
        </div>
      )}
      {children && <div class="actions">{children}</div>}
    </div>
  );
}

export function Warning({ children }: { children: ComponentChildren }) {
  return (
    <div class="message warning" role="status">
      {children}
    </div>
  );
}

export function count(number: number, singular: string, plural = `${singular}s`): string {
  return `${number.toLocaleString('en')} ${number === 1 ? singular : plural}`;
}
