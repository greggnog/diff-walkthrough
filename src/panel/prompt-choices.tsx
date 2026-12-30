import type { PromptChoice } from '../extension/messages.ts';
import { editedText, isKept, type PromptEdits } from './prompt-edits.ts';
import { count } from './text.tsx';

interface Props {
  prompts: PromptChoice[] | undefined;
  edits: PromptEdits;
  /** The agent that will receive the prompts. */
  agent: string;
  disabled: boolean;
  onChange: (edits: PromptEdits) => void;
}

/** Lets the developer check, edit, and leave out the prompts that were found. */
export function PromptChoices({ prompts, edits, agent, disabled, onChange }: Props) {
  if (prompts?.length === 0) return null;
  if (!prompts) {
    return (
      <p class="detail" role="status">
        Looking for the prompts behind these changes on this computer…
      </p>
    );
  }
  const conversations = new Map<string, PromptChoice[]>();
  for (const prompt of prompts) {
    const others = conversations.get(prompt.conversationId) ?? [];
    conversations.set(prompt.conversationId, [...others, prompt]);
  }
  const show = (prompt: PromptChoice) => (
    <Prompt
      key={prompt.id}
      prompt={prompt}
      edits={edits}
      disabled={disabled}
      onChange={(edit) => onChange({ ...edits, [prompt.id]: { ...edits[prompt.id], ...edit } })}
    />
  );

  return (
    <section class="prompts">
      <h2>Your prompts</h2>
      <p class="detail">
        Found in your Claude Code conversations on this computer. The selected ones are sent to{' '}
        {agent} when you start, to explain why the code changed. Edit or clear any that are private
        or unrelated.
      </p>
      {[...conversations].map(([id, all]) => {
        const others = all.filter((prompt) => !prompt.ledToEdit);
        const label = others.length < all.length ? 'other recent prompt' : 'recent prompt';
        return (
          <div key={id}>
            <h3>{all[0]!.conversationTitle}</h3>
            {all.filter((prompt) => prompt.ledToEdit).map(show)}
            {others.length > 0 && (
              <details>
                <summary>{count(others.length, label)} in this conversation</summary>
                {others.map(show)}
              </details>
            )}
          </div>
        );
      })}
    </section>
  );
}

interface PromptProps {
  prompt: PromptChoice;
  edits: PromptEdits;
  disabled: boolean;
  onChange: (edit: PromptEdits[string]) => void;
}

const MAX_ROWS = 6;

function Prompt({ prompt, edits, disabled, onChange }: PromptProps) {
  const kept = isKept(prompt, edits);
  const text = editedText(prompt, edits);
  const time = new Date(prompt.time).toLocaleString([], {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  return (
    <div class="prompt">
      <label class="choice">
        <input
          type="checkbox"
          checked={kept}
          disabled={disabled}
          onChange={(event) => onChange({ keep: event.currentTarget.checked })}
        />
        <span>Prompt from {time}</span>
      </label>
      <textarea
        aria-label={`Text of the prompt from ${time}`}
        rows={Math.min(MAX_ROWS, Math.max(text.split('\n').length, Math.ceil(text.length / 90)))}
        disabled={disabled || !kept}
        value={text}
        onInput={(event) => onChange({ text: event.currentTarget.value })}
      />
    </div>
  );
}
