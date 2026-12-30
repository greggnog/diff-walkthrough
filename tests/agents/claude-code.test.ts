import { describe, expect, test } from 'vitest';
import {
  ClaudeCodeConnector,
  MINIMUM_VERSION,
  type ClaudeCodeOptions,
  type ClaudeSdk,
} from '../../src/agents/claude-code/connector.ts';
import { isOlder } from '../../src/agents/claude-code/find-claude.ts';
import {
  testConnectorContract,
  type AgentScript,
  type ScriptedConnector,
} from './connector-contract.ts';

interface FakeTool {
  name: string;
  handler: (input: unknown) => Promise<{ content: { text: string }[]; isError: boolean }>;
}

const result = {
  type: 'result',
  subtype: 'success',
  is_error: false,
  total_cost_usd: 0.5,
  modelUsage: {
    main: { inputTokens: 1, cacheReadInputTokens: 2, cacheCreationInputTokens: 3, outputTokens: 4 },
  },
};

/** Stands in for the SDK. `messages` replaces everything after the start of the run. */
function fakeSdk(script: AgentScript & { noStart?: boolean }, messages?: unknown[]) {
  const seen: ScriptedConnector['seen'] = { tools: [], results: [], aborted: false };
  const options: Record<string, unknown>[] = [];
  let tools: FakeTool[] = [];

  async function* run(controller: AbortController) {
    seen.tools = tools.map((tool) => tool.name);
    const names = tools.map((tool) => `mcp__walkthrough__${tool.name}`);
    if (!script.noStart)
      yield { type: 'system', subtype: 'init', tools: [...names, ...(script.extraTools ?? [])] };
    for (const { tool, input } of script.calls ?? []) {
      const { content, isError } = await tools.find(({ name }) => name === tool)!.handler(input);
      seen.results.push({ text: content.map(({ text }) => text).join(''), isError });
    }
    if (script.throws) throw script.throws;
    if (script.waitForAbort) {
      await new Promise((resolve) => controller.signal.addEventListener('abort', resolve));
      seen.aborted = true;
      throw new Error('Aborted');
    }
    yield* messages ?? [result];
  }

  const sdk = {
    tool: (name: string, _description: string, _schema: unknown, handler: FakeTool['handler']) => ({
      name,
      handler,
    }),
    createSdkMcpServer: (server: { tools: FakeTool[] }) => {
      tools = server.tools;
      return server;
    },
    query: (parameters: { options: { abortController: AbortController } }) => {
      options.push(parameters.options);
      return run(parameters.options.abortController);
    },
  } as unknown as ClaudeSdk;
  return { sdk, seen, options };
}

const installed: ClaudeCodeOptions = {
  find: () => Promise.resolve('/bin/claude'),
  readVersion: () => Promise.resolve(MINIMUM_VERSION),
  readSettings: () => Promise.resolve({ helpers: {}, env: {} }),
};

const request = { optionId: 'claude-code', instructions: 'I', material: 'M', tools: [] };
const signal = new AbortController().signal;

describe('shared rules', () => {
  testConnectorContract(
    (script) => {
      const { sdk, seen } = fakeSdk(script);
      return { connector: new ClaudeCodeConnector({ ...installed, sdk }), seen };
    },
    { reportsTools: true },
  );
});

test('gives Claude Code no tools, settings, or saved session of its own', async () => {
  const { sdk, options } = fakeSdk({});
  await new ClaudeCodeConnector({ ...installed, sdk }).run(request, signal);
  expect(options[0]).toMatchObject({
    pathToClaudeCodeExecutable: '/bin/claude',
    systemPrompt: 'I',
    tools: [],
    permissionMode: 'dontAsk',
    settingSources: [],
    strictMcpConfig: true,
    persistSession: false,
  });
});

test("uses the developer's own way of signing in, without showing it to other programs", async () => {
  const { sdk, options } = fakeSdk({});
  const settings = {
    helpers: { apiKeyHelper: 'get-key' },
    env: { ANTHROPIC_AUTH_TOKEN: 'secret' },
  };
  const readSettings = () => Promise.resolve(settings);
  await new ClaudeCodeConnector({ ...installed, sdk, readSettings }).run(request, signal);
  expect(options[0]).toMatchObject({
    settings: settings.helpers,
    settingsDelivery: 'initialize',
    // The rest of the environment is still needed, for example to find programs.
    env: { ...process.env, ...settings.env },
  });
  expect(process.env['ANTHROPIC_AUTH_TOKEN']).not.toBe('secret');
});

test('reports usage', async () => {
  const { sdk } = fakeSdk({});
  const usage = await new ClaudeCodeConnector({ ...installed, sdk }).run(request, signal);
  expect(usage).toEqual({ inputTokens: 6, outputTokens: 4, estimatedCostUsd: 0.5 });
});

describe('errors from Claude Code', () => {
  const assistant = (error: string | undefined, text = 'sk-secret') => ({
    type: 'assistant',
    error,
    message: { content: [{ type: 'text', text }] },
  });
  const failure = { ...result, subtype: 'error_during_execution', is_error: true };

  test.each([
    ['authentication_failed', 'not-signed-in'],
    ['oauth_org_not_allowed', 'permission-refused'],
    ['rate_limit', 'usage-limit'],
    ['billing_error', 'usage-limit'],
    ['server_error', 'failed'],
  ])('%s becomes %s', async (reported, code) => {
    const { sdk } = fakeSdk({}, [assistant(reported), failure]);
    const run = new ClaudeCodeConnector({ ...installed, sdk }).run(request, signal);
    await expect(run).rejects.toMatchObject({
      code,
      message: expect.not.stringContaining('sk-secret') as string,
    });
  });

  test('recognizes a prompt that is too long', async () => {
    const { sdk } = fakeSdk({}, [assistant('invalid_request', 'Prompt is too long'), failure]);
    const run = new ClaudeCodeConnector({ ...installed, sdk }).run(request, signal);
    await expect(run).rejects.toMatchObject({ code: 'too-large' });
  });

  test('ignores an error that Claude Code recovered from', async () => {
    const { sdk } = fakeSdk({}, [assistant('overloaded'), assistant(undefined), result]);
    await expect(
      new ClaudeCodeConnector({ ...installed, sdk }).run(request, signal),
    ).resolves.toBeDefined();
  });

  test('does not accept a run that never reported its tools', async () => {
    const { sdk } = fakeSdk({ noStart: true });
    const run = new ClaudeCodeConnector({ ...installed, sdk }).run(request, signal);
    await expect(run).rejects.toMatchObject({
      code: 'failed',
      message: expect.stringContaining('which tools') as string,
    });
  });

  test('reports a run that ends without a result', async () => {
    const { sdk } = fakeSdk({}, []);
    const run = new ClaudeCodeConnector({ ...installed, sdk }).run(request, signal);
    await expect(run).rejects.toMatchObject({ code: 'failed' });
  });
});

describe('finding Claude Code', () => {
  test.each([
    ['not installed', { find: () => Promise.resolve(undefined) }, 'not-installed'],
    ['not starting', { readVersion: () => Promise.resolve(undefined) }, 'not-installed'],
    ['too old', { readVersion: () => Promise.resolve('2.1.87') }, 'outdated'],
  ])('%s', async (_, options, code) => {
    const connector = new ClaudeCodeConnector({ ...installed, ...options });
    const [option] = await connector.discover();
    expect(option?.unavailable?.code).toBe(code);
    await expect(connector.run(request, signal)).rejects.toMatchObject({ code });
  });

  test('is available when current, and compares versions as numbers', async () => {
    const [option] = await new ClaudeCodeConnector(installed).discover();
    expect(option?.unavailable).toBeUndefined();
    expect(isOlder('2.1.87', '2.1.358')).toBe(true);
    expect(isOlder('2.2.0', '2.1.358')).toBe(false);
    expect(isOlder('2.1.358', '2.1.358')).toBe(false);
  });
});
