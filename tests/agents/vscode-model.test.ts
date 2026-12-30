import { describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { VsCodeModelConnector, type ModelApi } from '../../src/agents/vscode-model/connector.ts';
import type { ToolDefinition } from '../../src/core/agent/connector.ts';
import { createWalkthrough } from '../../src/core/agent/create-walkthrough.ts';
import { readUncommitted } from '../../src/core/git/change-set.ts';
import { createGit } from '../../src/core/git/run-git.ts';
import { sampleRepo } from '../fixtures/sample-repo.ts';
import {
  testConnectorContract,
  type AgentScript,
  type ScriptedConnector,
} from './connector-contract.ts';

class TextPart {
  readonly value: string;
  constructor(value: string) {
    this.value = value;
  }
}
class ToolCallPart {
  readonly callId: string;
  readonly name: string;
  readonly input: object;
  constructor(callId: string, name: string, input: object) {
    this.callId = callId;
    this.name = name;
    this.input = input;
  }
}
class ToolResultPart {
  readonly callId: string;
  readonly content: TextPart[];
  constructor(callId: string, content: TextPart[]) {
    this.callId = callId;
    this.content = content;
  }
}
interface Message {
  role: string;
  content: string | unknown[];
}
class TokenSource {
  readonly #controller = new AbortController();
  readonly token = {
    onCancellationRequested: (listener: () => void) =>
      this.#controller.signal.addEventListener('abort', listener),
  };
  cancel = () => this.#controller.abort();
  dispose = () => undefined;
}
interface RequestOptions {
  tools: { name: string; inputSchema: object }[];
}
type Reply = (messages: Message[], token: TokenSource['token']) => unknown[] | Promise<unknown[]>;

/** Stands in for VS Code. Each reply is what the model streams for one request. */
function fakeVsCode(reply: Reply, ...models: object[]) {
  const requests: { messages: Message[]; options: RequestOptions }[] = [];
  const sendRequest = vi.fn(
    (messages: Message[], options: RequestOptions, token: TokenSource['token']) => {
      // The rule of Copilot's Auto, which failed in the first live run.
      if (typeof messages.at(-1)?.content !== 'string') {
        return Promise.reject(new Error('Auto mode needs a prompt to route a request.'));
      }
      requests.push({ messages: [...messages], options });
      async function* stream() {
        yield* await reply(messages, token);
      }
      return Promise.resolve({ stream: stream() });
    },
  );
  const chat = { id: 'm', vendor: 'copilot', name: 'Model', maxInputTokens: 100_000, sendRequest };
  const api = {
    lm: {
      selectChatModels: () =>
        Promise.resolve(
          (models.length > 0 ? models : [{}]).map((model) => ({ ...chat, ...model })),
        ),
    },
    CancellationTokenSource: TokenSource,
    LanguageModelChatMessage: {
      User: (content: unknown) => ({ role: 'user', content }),
      Assistant: (content: unknown) => ({ role: 'assistant', content }),
    },
    LanguageModelTextPart: TextPart,
    LanguageModelToolCallPart: ToolCallPart,
    LanguageModelToolResultPart: ToolResultPart,
  } as unknown as ModelApi;
  return { connector: new VsCodeModelConnector(api), requests, sendRequest };
}

const call = (name: string, input: object, id = name) => new ToolCallPart(id, name, input);
const signal = new AbortController().signal;
const echo: ToolDefinition = {
  name: 'echo',
  description: 'Repeats its input',
  schema: z.object({ value: z.string().optional() }),
  handler: (input) => Promise.resolve({ text: JSON.stringify(input), isError: false }),
};
const request = { optionId: 'vscode:copilot/m', instructions: 'I', material: 'M', tools: [echo] };

describe('shared rules', () => {
  testConnectorContract(
    (script: AgentScript) => {
      const seen: ScriptedConnector['seen'] = { tools: [], results: [], aborted: false };
      const calls = [
        ...(script.extraTools ?? []).map((tool) => ({ tool, input: {} })),
        ...(script.calls ?? []),
      ];
      const { connector, sendRequest } = fakeVsCode(async (messages, token) => {
        seen.tools = sendRequest.mock.calls[0]![1].tools.map(({ name }) => name);
        const results = messages.at(-2)!.content;
        if (Array.isArray(results)) {
          for (const { content } of results as ToolResultPart[]) {
            const text = content[0]!.value;
            const isError = text.startsWith('Error: ');
            seen.results.push({ text: text.replace('Error: ', ''), isError });
          }
        }
        if (script.throws) throw script.throws;
        if (script.waitForAbort) {
          await new Promise<void>((resolve) => token.onCancellationRequested(resolve));
          seen.aborted = true;
          throw new Error('Canceled');
        }
        const next = calls.shift();
        return next ? [call(next.tool, next.input as object)] : [new TextPart('Done')];
      });
      return { connector, seen };
    },
    { reportsTools: false },
  );
});

test('lists the models of every provider, with their limits', async () => {
  const { connector, sendRequest } = fakeVsCode(() => [], { vendor: 'other', name: 'Local' });
  expect(await connector.discover()).toEqual([
    { id: 'vscode:other/m', label: 'Local (other)', inputTokenLimit: 100_000 },
  ]);
  expect(sendRequest).not.toHaveBeenCalled();
});

test("leaves out Copilot's helper models, and tells apart models with the same name", async () => {
  const { connector } = fakeVsCode(
    () => [],
    { id: 'gpt-4o-mini', name: 'GPT-4o mini' },
    { id: 'auto', name: 'Auto' },
    { id: 'copilot-utility-small', name: 'GPT-4o mini' },
    { id: 'copilot-utility', name: 'GPT-4.1' },
    { id: 'copilot-dictation-cleanup-luna', name: 'Luna' },
    { id: 'copilot-fusion', name: 'Fusion' },
    { id: 'luna', name: 'Luna' },
    { id: 'luna-2', name: 'Luna' },
  );
  expect((await connector.discover()).map(({ label }) => label)).toEqual([
    'GPT-4o mini (Copilot)',
    'Auto (Copilot)',
    'Fusion (Copilot)',
    'Luna (Copilot), luna',
    'Luna (Copilot), luna-2',
  ]);
});

test('keeps the conversation going, with several calls in one reply', async () => {
  const replies = [
    [
      new TextPart('Hm'),
      call('echo', { value: 'a' }, '1'),
      { future: 'part' },
      call('echo', {}, '2'),
    ],
    [new TextPart('Done')],
  ];
  const { connector, requests } = fakeVsCode(() => replies.shift()!);
  expect(await connector.run(request, signal)).toEqual({ requests: 2 });
  expect(requests[0]!.messages).toEqual([
    { role: 'user', content: 'I' },
    { role: 'user', content: 'M' },
  ]);
  expect(requests[1]!.messages.slice(2)).toEqual([
    {
      role: 'assistant',
      content: [new TextPart('Hm'), call('echo', { value: 'a' }, '1'), call('echo', {}, '2')],
    },
    {
      role: 'user',
      content: [
        new ToolResultPart('1', [new TextPart('{"value":"a"}')]),
        new ToolResultPart('2', [new TextPart('{}')]),
      ],
    },
    { role: 'user', content: expect.stringContaining('Continue') as string },
  ]);
  expect(requests[0]!.options.tools[0]).toMatchObject({
    name: 'echo',
    inputSchema: { type: 'object', properties: { value: { type: 'string' } } },
  });
  expect(requests[0]!.options.tools[0]!.inputSchema).not.toHaveProperty('$schema');
});

describe('problems', () => {
  const problem = (code: string, message = 'sk-secret') =>
    Object.assign(new Error(message), { code });

  test.each([
    ['refused permission', problem('NoPermissions'), 'permission-refused'],
    ['a blocked model', problem('Blocked'), 'usage-limit'],
    ['a used up allowance', problem('Unknown', 'You exceeded your quota sk-secret'), 'usage-limit'],
    [
      'a model that is only for VS Code',
      new Error('Model gpt-5.6-luna is only available to VS Code core. sk-secret'),
      'permission-refused',
    ],
    ['a model that is gone', problem('NotFound'), 'failed'],
    ['too much text', problem('Unknown', 'Message exceeds token limit. sk-secret'), 'too-large'],
    ['anything else', problem('Unknown'), 'failed'],
    [
      'the real error as the cause',
      Object.assign(new Error('Failed', { cause: new Error('Rate limited sk-secret') }), {
        code: 'Unknown',
      }),
      'usage-limit',
    ],
  ])('%s', async (_, error, code) => {
    const { connector } = fakeVsCode(() => Promise.reject(error));
    await expect(connector.run(request, signal)).rejects.toMatchObject({
      code,
      message: expect.not.stringContaining('sk-secret') as string,
    });
  });

  test('a model that never uses a tool', async () => {
    const { connector } = fakeVsCode(() => [new TextPart('Here is my review')]);
    const run = connector.run(request, signal);
    await expect(run).rejects.toMatchObject({ code: 'no-tool-support' });
  });

  test('a model that never stops', async () => {
    const { connector, sendRequest } = fakeVsCode(() => [call('echo', {})]);
    await expect(connector.run(request, signal)).rejects.toMatchObject({ code: 'failed' });
    expect(sendRequest).toHaveBeenCalledTimes(50);
  });

  test('a model that is not in the list', async () => {
    const { connector, sendRequest } = fakeVsCode(() => []);
    const run = connector.run({ ...request, optionId: 'vscode:copilot/gone' }, signal);
    await expect(run).rejects.toMatchObject({ code: 'failed' });
    expect(sendRequest).not.toHaveBeenCalled();
  });

  test('a change that is too large for a small model is refused before sending', async () => {
    const { connector, sendRequest } = fakeVsCode(() => [], { maxInputTokens: 200 });
    const repoRoot = sampleRepo();
    const git = createGit(repoRoot);
    const [agent] = await connector.discover();
    const creating = createWalkthrough({
      git,
      review: await readUncommitted({ git, repoRoot }),
      background: { prompts: [] },
      connector,
      agent: agent!,
      signal,
    });
    await expect(creating).rejects.toMatchObject({ code: 'too-large' });
    expect(sendRequest).not.toHaveBeenCalled();
  });
});
