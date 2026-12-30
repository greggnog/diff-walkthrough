import { basename, relative, resolve, sep } from 'node:path';
import type * as claudeSdk from '@anthropic-ai/claude-agent-sdk';
import type { ChangedCode, FoundPrompt, PromptQuery } from '../../core/agent/connector.ts';

// The rules are explained in specs/001-change-walkthrough/research.md (R9).

export type ConversationSdk = Pick<typeof claudeSdk, 'listSessions' | 'importSessionToStore'>;
type Conversation = Awaited<ReturnType<ConversationSdk['listSessions']>>[number];

/** The fields that are used. The SDK does not describe them, so nothing is taken for granted. */
interface Message {
  type: string;
  uuid?: string;
  timestamp?: string;
  origin?: { kind?: unknown };
  message?: { content?: unknown };
}

const MAX_CONVERSATIONS = 20;
/** Shorter pieces of code, such as "return true;", could be in a command by chance. */
const MIN_LENGTH = 15;

/** Finds the prompts behind uncommitted changes. Only reads files on this computer. */
export async function findPrompts(
  sdk: ConversationSdk,
  { repoRoot, changes, since }: PromptQuery,
): Promise<FoundPrompt[]> {
  const sinceTime = since?.getTime() ?? 0;
  const conversations = (await sdk.listSessions())
    .filter(({ cwd, lastModified }) => lastModified > sinceTime && isRelated(cwd, repoRoot))
    .sort((a, b) => b.lastModified - a.lastModified)
    .slice(0, MAX_CONVERSATIONS);

  const found: FoundPrompt[] = [];
  // One at a time, because conversations can be large.
  for (const conversation of conversations) {
    const messages = await readMessages(sdk, conversation.sessionId);
    found.push(...findInConversation(conversation, messages, repoRoot, changes, sinceTime));
  }
  // Conversations with recognized edits first. Otherwise, the newest stay first.
  const edited = new Set(found.filter((p) => p.ledToEdit).map((p) => p.conversationId));
  return found.sort(
    (a, b) => Number(edited.has(b.conversationId)) - Number(edited.has(a.conversationId)),
  );
}

/**
 * Reads the whole conversation, in the order it happened. `getSessionMessages` would leave out everything
 * before the last time that Claude Code summarized the conversation.
 */
async function readMessages(sdk: ConversationSdk, sessionId: string): Promise<Message[]> {
  const messages: Message[] = [];
  const store: claudeSdk.SessionStore = {
    append: (_key, entries) => {
      messages.push(...(entries as Message[]));
      return Promise.resolve();
    },
    load: () => Promise.resolve(null),
  };
  await sdk.importSessionToStore(sessionId, store, { includeSubagents: false });
  return messages
    .filter(({ type, timestamp }) => timestamp && (type === 'user' || type === 'assistant'))
    .sort((a, b) => Date.parse(a.timestamp!) - Date.parse(b.timestamp!));
}

function findInConversation(
  { sessionId, summary, cwd = '' }: Conversation,
  messages: Message[],
  repoRoot: string,
  changes: ChangedCode[],
  sinceTime: number,
): FoundPrompt[] {
  const prompts: FoundPrompt[] = [];
  const check = toolCheck(repoRoot, cwd, changes);
  let latest: FoundPrompt | undefined;
  let isRelevant = false;

  for (const message of messages) {
    const time = new Date(message.timestamp!);
    if (Number.isNaN(time.getTime())) continue;
    if (message.type === 'user' && message.origin?.kind === 'human' && message.uuid) {
      const text = typedText(message.message?.content);
      if (text === '') continue;
      latest = {
        id: message.uuid,
        conversationId: sessionId,
        conversationTitle: summary,
        time,
        text,
        ledToEdit: false,
      };
      prompts.push(latest);
    } else if (message.type === 'assistant' && latest && time.getTime() > sinceTime) {
      if (latest.ledToEdit) continue;
      const uses = blocksOf(message.message?.content).map(check);
      latest.ledToEdit = uses.some(({ edits }) => edits);
      isRelevant ||= uses.some(({ usesFile }) => usesFile);
    }
  }
  // Not every edit can be recognized, so the developer decides about conversations that only used a file.
  if (!isRelevant) return [];
  // A prompt such as "commit this, then do the next part" is older than the commit, but its edits are not.
  return prompts.filter((prompt) => prompt.ledToEdit || prompt.time.getTime() > sinceTime);
}

interface Block {
  type?: unknown;
  text?: unknown;
  input?: Record<string, unknown>;
}

function blocksOf(content: unknown): Block[] {
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  return Array.isArray(content) ? (content as Block[]) : [];
}

/** What the developer typed, without what the editor or Claude Code added to it. */
function typedText(content: unknown): string {
  const text = blocksOf(content)
    .map((block) => (block.type === 'text' && typeof block.text === 'string' ? block.text : ''))
    .join('\n');
  const command = /<command-name>(.*?)<\/command-name>/s.exec(text)?.[1];
  if (command !== undefined) {
    const values = /<command-args>(.*?)<\/command-args>/s.exec(text)?.[1] ?? '';
    return `${command} ${values}`.trim();
  }
  return text.replace(/<(ide_\w+|system-reminder)\b[^>]*>.*?<\/\1>/gs, '').trim();
}

interface ToolUse {
  /** It read or wrote a changed file, or may have. */
  usesFile: boolean;
  /** It wrote code that is still part of the change. */
  edits: boolean;
}

/** Returns a check for what a tool call did with the changed files. */
function toolCheck(repoRoot: string, cwd: string, changes: ChangedCode[]) {
  const paths = new Set(changes.map(({ path }) => comparable(resolve(repoRoot, path))));
  const files = changes.map(({ path, addedLines }) => ({
    path: comparable(path),
    name: basename(path),
    lines: addedLines.map((line) => line.trim()).filter((line) => line.length >= MIN_LENGTH),
  }));

  return ({ type, input }: Block): ToolUse => {
    if (type !== 'tool_use' || !input) return { usesFile: false, edits: false };
    // Edit and Write give the new text along with the path. Read gives only the path.
    const path = input.file_path ?? input.notebook_path;
    if (typeof path === 'string') {
      const usesFile = paths.has(comparable(resolve(cwd, path)));
      const writes = ['content', 'new_string', 'new_source', 'edits'].some((name) => name in input);
      return { usesFile, edits: usesFile && writes };
    }
    // Shell commands can write in any way, so look for a changed file's name and its new code.
    const { command } = input;
    if (typeof command !== 'string') return { usesFile: false, edits: false };
    const named = files.filter(({ name }) => command.includes(name));
    const edits =
      named.length > 0 &&
      containsPartOf(
        command,
        named.flatMap(({ lines }) => lines),
      );
    const written = comparable(command.replaceAll('\\', '/'));
    return { usesFile: edits || named.some((file) => written.includes(file.path)), edits };
  };
}

/** Whether the command contains at least half of a line. A replacement often names only the part that changes. */
function containsPartOf(command: string, lines: string[]): boolean {
  // Looking up short pieces first keeps this fast for long commands and large changes.
  const pieces = new Set<string>();
  for (let i = 0; i + MIN_LENGTH <= command.length; i++)
    pieces.add(command.slice(i, i + MIN_LENGTH));
  return lines.some((line) => {
    const length = Math.max(MIN_LENGTH, Math.ceil(line.length / 2));
    for (let i = 0; i + length <= line.length; i++) {
      if (
        pieces.has(line.slice(i, i + MIN_LENGTH)) &&
        command.includes(line.slice(i, i + length))
      ) {
        return true;
      }
    }
    return false;
  });
}

/** Conversations are often started in a folder above the repository, or in one inside it. */
function isRelated(cwd: string | undefined, repoRoot: string): boolean {
  if (!cwd) return false;
  const [folder, root] = [comparable(resolve(cwd)), comparable(resolve(repoRoot))];
  return isInside(folder, root) || isInside(root, folder);
}

function isInside(path: string, folder: string): boolean {
  const way = relative(folder, path);
  return (
    way === '' || (way !== '..' && !way.startsWith(`..${sep}`) && resolve(folder, way) === path)
  );
}

const comparable = (path: string): string =>
  process.platform === 'linux' ? path : path.toLowerCase();
