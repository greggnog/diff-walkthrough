import { useEffect, useState } from 'preact/hooks';
import type { PanelMessage, WalkthroughView } from '../extension/messages.ts';
import { count } from './text.tsx';
import { VisibleText } from './visible-text.tsx';

interface ProgressProps {
  walkthrough: WalkthroughView;
  isRunning: boolean;
  send: (message: PanelMessage) => void;
}

/**
 * Shows what is known while the agent works. Agents do not say how far along they are, so the bar only counts
 * finished steps. The movement, the time, and the last lookup show that work goes on between them.
 */
export function Progress({ walkthrough, isRunning, send }: ProgressProps) {
  if (!isRunning) return null;
  const { steps, overview, agent, elapsedMs = 0, lastLookup } = walkthrough;
  const done = steps.filter(({ step }) => step.status !== 'pending').length;
  return (
    <div class="progress">
      <p>
        {overview
          ? `Unfinished: ${done} of ${count(steps.length, 'step')} ready`
          : `${agent} is reading the changes…`}
      </p>
      <div class="bar">
        <progress aria-label="Progress" {...(overview ? { value: done, max: steps.length } : {})} />
      </div>
      <p class="detail">
        {overview ? 'Writing the steps' : 'Preparing the overview'} · <Elapsed ms={elapsedMs} />
      </p>
      {/* Always there and on one line, so that the button below does not move. */}
      <p class="detail lookup">
        {lastLookup?.kind === 'search' && 'Searched the code'}
        {lastLookup?.kind === 'file' && (
          <span title={lastLookup.path}>
            Looked at <VisibleText text={lastLookup.path.split('/').at(-1)!} />
          </span>
        )}
      </p>
      <button type="button" class="secondary" onClick={() => send({ type: 'cancel' })}>
        Stop
      </button>
    </div>
  );
}

/** Counts on from the time that had passed when the extension sent it. */
function Elapsed({ ms }: { ms: number }) {
  const [shown, setShown] = useState(ms);
  useEffect(() => {
    const start = Date.now() - ms;
    const show = () => setShown(Date.now() - start);
    show();
    const timer = setInterval(show, 1000);
    return () => clearInterval(timer);
  }, [ms]);
  const seconds = Math.max(0, Math.floor(shown / 1000));
  const minutes = Math.floor(seconds / 60);
  return <>{minutes > 0 ? `${minutes} min ${seconds % 60} s` : `${seconds} s`}</>;
}
