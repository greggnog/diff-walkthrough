import type { PromptChoice } from '../extension/messages.ts';

/** What the developer changed about each prompt, by its ID. */
export type PromptEdits = Record<string, { keep?: boolean; text?: string }>;

export const isKept = ({ id, ledToEdit }: PromptChoice, edits: PromptEdits): boolean =>
  edits[id]?.keep ?? ledToEdit;

export const editedText = ({ id, text }: PromptChoice, edits: PromptEdits): string =>
  edits[id]?.text ?? text;

/** Exactly what will be sent. */
export function keptPrompts(
  prompts: PromptChoice[] = [],
  edits: PromptEdits,
): { id: string; text: string }[] {
  return prompts
    .filter((prompt) => isKept(prompt, edits))
    .map((prompt) => ({ id: prompt.id, text: editedText(prompt, edits) }))
    .filter(({ text }) => text.trim() !== '');
}
