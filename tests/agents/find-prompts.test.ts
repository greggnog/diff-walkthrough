import { join, resolve } from 'node:path';
import type { SessionStoreEntry } from '@anthropic-ai/claude-agent-sdk';
import { expect, test, vi } from 'vitest';
import { findPrompts, type ConversationSdk } from '../../src/agents/claude-code/find-prompts.ts';

// All conversations here are invented.

const root = resolve('/work/project');
const upload = join(root, 'src', 'upload.ts');
const since = new Date('2026-01-01T10:00:00Z');
const newLine = 'await withRetry(() => send(file), 3);';
const query = {
  repoRoot: root,
  changes: [{ path: 'src/upload.ts', addedLines: [`    ${newLine}`, '}'] }],
  since,
};

let next = 0;
const at = (minute: number) => new Date(since.getTime() + minute * 60_000).toISOString();
const user = (minute: number, content: unknown, more: object = { origin: { kind: 'human' } }) => ({
  type: 'user',
  uuid: `u${++next}`,
  timestamp: at(minute),
  message: { content },
  ...more,
});
const uses = (minute: number, input: object) => ({
  type: 'assistant',
  uuid: `a${++next}`,
  timestamp: at(minute),
  message: { content: [{ type: 'tool_use', name: 'Any', input }] },
});
const edit = (minute: number, path = upload) =>
  uses(minute, { file_path: path, old_string: 'a', new_string: 'b' });

interface Fake {
  messages: object[];
  cwd?: string;
  lastModified?: number;
}

async function find(conversations: Record<string, Fake>, more: object = {}) {
  const importSessionToStore = vi.fn<ConversationSdk['importSessionToStore']>(async (id, store) => {
    // In small batches, as the SDK does with long conversations.
    for (const message of conversations[id]!.messages) {
      await store.append({ projectKey: '', sessionId: id }, [message as SessionStoreEntry]);
    }
  });
  const sdk = {
    listSessions: () =>
      Promise.resolve(
        Object.entries(conversations).map(([sessionId, fake]) => ({
          sessionId,
          summary: `Title ${sessionId}`,
          cwd: fake.cwd ?? root,
          lastModified: fake.lastModified ?? since.getTime() + 3_600_000,
        })),
      ),
    importSessionToStore,
  } as unknown as ConversationSdk;
  const prompts = await findPrompts(sdk, { ...query, ...more });
  const read = importSessionToStore.mock.calls.map(([id]) => id);
  return { prompts, read, texts: prompts.map(({ text, ledToEdit }) => [text, ledToEdit]) };
}

test('finds the prompt that led to an edit, and offers the others from that conversation', async () => {
  const { prompts, texts } = await find({
    c1: { messages: [user(1, 'Should uploads retry?'), user(2, 'yes'), edit(3)] },
  });
  expect(texts).toEqual([
    ['Should uploads retry?', false],
    ['yes', true],
  ]);
  expect(prompts[1]).toMatchObject({
    conversationId: 'c1',
    conversationTitle: 'Title c1',
    time: new Date(at(2)),
  });
});

test('goes by when the edit was made, not when the prompt was sent', async () => {
  const { texts } = await find({
    c1: {
      messages: [
        user(-9, 'Old work'),
        edit(-8),
        user(-2, 'Commit this, then add retries'),
        edit(-1),
        edit(5),
      ],
    },
  });
  expect(texts).toEqual([['Commit this, then add retries', true]]);
  expect((await find({ c1: { messages: [user(-9, 'Old'), edit(-8)] } })).texts).toEqual([]);
});

test('uses only text that the developer typed', async () => {
  const { texts } = await find({
    c1: {
      messages: [
        user(1, [
          { type: 'text', text: '<ide_opened_file>The user opened a file</ide_opened_file>' },
          { type: 'image' },
          { type: 'text', text: 'Add retries' },
        ]),
        user(2, 'Text of a skill', { isMeta: true }),
        user(3, 'Report of a subagent', { origin: { kind: 'task-notification' } }),
        user(4, [{ type: 'tool_result', content: 'Output' }], {}),
        user(5, '<system-reminder>Only a reminder</system-reminder>'),
        edit(6),
        user(7, '<command-name>/fix</command-name><command-args>the tests</command-args>'),
      ],
    },
  });
  expect(texts).toEqual([
    ['Add retries', true],
    ['/fix the tests', false],
  ]);
});

test('includes prompts from before the conversation was summarized', async () => {
  const { texts } = await find({
    c1: {
      messages: [
        user(1, 'Add retries'),
        { type: 'system', subtype: 'compact_boundary', timestamp: at(4) },
        user(5, 'Summary of the conversation', { isCompactSummary: true }),
        edit(6),
        // Kept messages can be saved again after the summary, out of order.
        edit(2),
      ],
    },
  });
  expect(texts).toEqual([['Add retries', true]]);
});

test('recognizes shell commands by the code they wrote', async () => {
  const run = async (command: string) =>
    (await find({ c1: { messages: [user(1, 'Go'), uses(2, { command })] } })).texts;
  const selected = [['Go', true]];
  const offered = [['Go', false]];
  expect(await run(`cat > src/upload.ts <<'E'\n  ${newLine}\nE`)).toEqual(selected);
  expect(await run(`cd src; echo "${newLine}" > upload.ts`)).toEqual(selected);
  // Only the part that changes, as in a real conversation that was missed.
  const replace = "sed -i 's/withRetry(() => send(file), 1)/withRetry(() => send(file), 3)/'";
  expect(await run(`${replace} src/upload.ts; git diff src/upload.ts`)).toEqual(selected);
  // These may have changed the file, so the developer decides.
  expect(await run("sed -i 's/1/3/' src/upload.ts")).toEqual(offered);
  expect(await run("(Get-Content src\\upload.ts) -replace '1', '3'")).toEqual(offered);
  expect(await run('grep "await withRetry" src/upload.ts')).toEqual(offered);
  expect(await run(`echo "${newLine}" > other.ts`)).toEqual([]);
});

test('offers prompts from conversations that only read a changed file, after those with edits', async () => {
  const { texts } = await find({
    newest: {
      messages: [user(1, 'Explain it'), uses(2, { file_path: upload })],
      lastModified: 9e15,
    },
    older: { messages: [user(1, 'Change it'), edit(2)] },
  });
  expect(texts).toEqual([
    ['Change it', true],
    ['Explain it', false],
  ]);
});

test('ignores conversations about other files', async () => {
  const messages = [
    user(1, 'Go'),
    edit(3, join(root, 'README.md')),
    edit(4, resolve('/work/other/src/upload.ts')),
    uses(5, { command: 'npm test' }),
  ];
  expect((await find({ c1: { messages } })).prompts).toEqual([]);
});

test('stays fast with long commands and large changes', async () => {
  const addedLines = Array.from(
    { length: 10_000 },
    (_, i) => `const value${i} = compute(${i}, 'some text');`,
  );
  const command = 'src/upload.ts ' + 'unrelated words in a long command; '.repeat(500);
  const messages = [user(1, 'Go'), ...Array.from({ length: 20 }, () => uses(2, { command }))];
  const started = performance.now();
  await find({ c1: { messages } }, { changes: [{ path: 'src/upload.ts', addedLines }] });
  expect(performance.now() - started).toBeLessThan(5000);
});

test('looks in conversations from folders above and inside the repository, newest first', async () => {
  const messages = [user(1, 'Go'), edit(2)];
  const base = since.getTime();
  const { prompts, read } = await find({
    inside: { messages, cwd: join(root, 'src'), lastModified: base + 1 },
    above: { messages, cwd: resolve('/work'), lastModified: base + 2 },
    other: { messages, cwd: resolve('/work/project-2') },
    old: { messages, lastModified: base - 1 },
  });
  expect(prompts.map(({ conversationId }) => conversationId)).toEqual(['above', 'inside']);
  expect(read).toEqual(['above', 'inside']);
});

test('reads at most 20 conversations', async () => {
  const many = Array.from({ length: 25 }, (_, i) => [`c${i}`, { messages: [] }] as [string, Fake]);
  expect((await find(Object.fromEntries(many))).read).toHaveLength(20);
});

test('works without any commit, and with messages it does not understand', async () => {
  const messages = [{ type: 'user' }, { type: 'assistant', message: 'x' }, user(1, 'Go'), edit(2)];
  expect((await find({ c1: { messages } }, { since: undefined })).texts).toEqual([['Go', true]]);
  expect((await find({})).prompts).toEqual([]);
});
