import { tmpdir } from 'node:os';
import * as claudeSdk from '@anthropic-ai/claude-agent-sdk';
import type { SDKAssistantMessageError, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import {
  AgentError,
  type AgentConnector,
  type AgentOption,
  type AgentRequest,
  type AgentUsage,
  type FoundPrompt,
  type PromptQuery,
  type ToolDefinition,
} from '../../core/agent/connector.ts';
import { findPrompts, type ConversationSdk } from './find-prompts.ts';
import { findClaude, isOlder, readClaudeVersion } from './find-claude.ts';
import { readSignInSettings, type SignInSettings } from './sign-in-settings.ts';

/** The oldest version that has been tried, in the trial in research.md (R12). */
export const MINIMUM_VERSION = '2.1.358';

const LABEL = 'Claude Code';
const SERVER = 'walkthrough';
const INPUT_TOKEN_LIMIT = 200_000;
/** Stops an agent that keeps calling tools without getting anywhere. */
const MAX_TURNS = 100;

export type ClaudeSdk = Pick<typeof claudeSdk, 'query' | 'tool' | 'createSdkMcpServer'>;

export interface ClaudeCodeOptions {
  /** Path to `claude`, if the developer has set one. */
  claudePath?: string | undefined;
  /** Replaced in tests. */
  sdk?: ClaudeSdk;
  conversations?: ConversationSdk;
  find?: () => Promise<string | undefined>;
  readVersion?: (path: string) => Promise<string | undefined>;
  readSettings?: () => Promise<SignInSettings>;
}

export class ClaudeCodeConnector implements AgentConnector {
  readonly kind = 'claude-code';
  readonly #options: ClaudeCodeOptions;

  constructor(options: ClaudeCodeOptions = {}) {
    this.#options = options;
  }

  async discover(): Promise<AgentOption[]> {
    const option = { id: 'claude-code', label: LABEL, inputTokenLimit: INPUT_TOKEN_LIMIT };
    try {
      await this.#locate();
      return [option];
    } catch (error) {
      if (error instanceof AgentError) return [{ ...option, unavailable: error }];
      throw error;
    }
  }

  async run(request: AgentRequest, signal: AbortSignal): Promise<AgentUsage> {
    if (signal.aborted) throw cancelled();
    const path = await this.#locate();
    const abortController = new AbortController();
    const abort = () => abortController.abort();
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    try {
      return await this.#run(request, path, abortController);
    } catch (error) {
      if (signal.aborted) throw cancelled();
      if (error instanceof AgentError) throw error;
      // The original message may contain code or account details, so it is kept only as the cause.
      throw failed('Claude Code stopped unexpectedly.', error);
    } finally {
      signal.removeEventListener('abort', abort);
      abort();
    }
  }

  findPrompts(query: PromptQuery): Promise<FoundPrompt[]> {
    return findPrompts(this.#options.conversations ?? claudeSdk, query);
  }

  async #run(request: AgentRequest, path: string, abortController: AbortController) {
    const { query, tool, createSdkMcpServer } = this.#options.sdk ?? claudeSdk;
    const { helpers, env } = await (this.#options.readSettings ?? readSignInSettings)();
    let toolsChecked = false;
    const server = createSdkMcpServer({
      name: SERVER,
      tools: request.tools.map((definition) =>
        toSdkTool(tool, definition, abortController.signal, () => toolsChecked),
      ),
    });
    const toolNames = request.tools.map((definition) => `mcp__${SERVER}__${definition.name}`);

    // See research.md (R2). The agent gets our tools and nothing else, and starts outside the repository,
    // so nothing there can change how it behaves.
    const messages = query({
      prompt: request.material,
      options: {
        abortController,
        pathToClaudeCodeExecutable: path,
        cwd: tmpdir(),
        systemPrompt: request.instructions,
        tools: [],
        mcpServers: { [SERVER]: server },
        allowedTools: toolNames,
        permissionMode: 'dontAsk',
        settingSources: [],
        settings: helpers,
        // Not as arguments, which other users of the computer can see.
        settingsDelivery: 'initialize',
        env: { ...process.env, ...env },
        strictMcpConfig: true,
        persistSession: false,
        maxTurns: MAX_TURNS,
      },
    });

    let lastError: AgentError | undefined;
    for await (const message of messages) {
      if (message.type === 'system' && message.subtype === 'init') {
        checkTools(message.tools, toolNames);
        toolsChecked = true;
      } else if (message.type === 'assistant') {
        lastError = message.error ? toAgentError(message.error, textOf(message)) : undefined;
      } else if (message.type === 'result') {
        if (lastError) throw lastError;
        if (!toolsChecked) throw failed('Claude Code did not report which tools it has.');
        if (message.subtype !== 'success' || message.is_error) {
          throw failed(`Claude Code stopped early (${message.subtype}).`);
        }
        return usageOf(message);
      }
    }
    throw lastError ?? failed('Claude Code stopped without a result.');
  }

  async #locate(): Promise<string> {
    const { claudePath, find = findClaude, readVersion = readClaudeVersion } = this.#options;
    const path = claudePath || (await find());
    if (!path) {
      throw new AgentError(
        'not-installed',
        'Claude Code was not found.',
        'Install Claude Code and sign in, or set diffWalkthrough.claudePath to its location.',
      );
    }
    const version = await readVersion(path);
    if (!version) {
      throw new AgentError(
        'not-installed',
        'Claude Code could not be started.',
        `Check that "${path}" is Claude Code, and that "claude --version" works in a terminal.`,
      );
    }
    if (isOlder(version, MINIMUM_VERSION)) {
      throw new AgentError(
        'outdated',
        `Claude Code ${version} is too old. Version ${MINIMUM_VERSION} or later is needed.`,
        'Run "claude update" in a terminal, then try again.',
      );
    }
    return path;
  }
}

function toSdkTool(
  tool: ClaudeSdk['tool'],
  definition: ToolDefinition,
  signal: AbortSignal,
  isReady: () => boolean,
) {
  return tool(
    definition.name,
    definition.description,
    definition.schema.shape,
    async (input: unknown) => {
      if (!isReady()) throw new Error('A tool was called before the tools were checked');
      const { text, isError } = await definition.handler(input, signal);
      return { content: [{ type: 'text' as const, text }], isError };
    },
    { alwaysLoad: true },
  );
}

function checkTools(actual: string[], expected: string[]): void {
  const extra = actual.filter((name) => !expected.includes(name));
  const missing = expected.filter((name) => !actual.includes(name));
  if (extra.length === 0 && missing.length === 0) return;
  const details = [
    extra.length > 0 ? `unexpected tools: ${extra.join(', ')}` : '',
    missing.length > 0 ? `missing tools: ${missing.join(', ')}` : '',
  ];
  throw new AgentError(
    'failed',
    `Claude Code did not start with exactly the tools it was given (${details.filter(Boolean).join('; ')}).`,
    'Update Claude Code and this extension. The walkthrough was stopped to keep your files safe.',
  );
}

type AssistantMessage = Extract<SDKMessage, { type: 'assistant' }>;
type ResultMessage = Extract<SDKMessage, { type: 'result' }>;

function textOf(message: AssistantMessage): string {
  return message.message.content
    .map((block) => (block.type === 'text' ? block.text : ''))
    .join('\n');
}

function toAgentError(error: SDKAssistantMessageError, text: string): AgentError {
  switch (error) {
    case 'authentication_failed':
      return new AgentError(
        'not-signed-in',
        'Claude Code is not signed in.',
        'Run "claude" in a terminal and check that it answers there, then try again.',
      );
    case 'oauth_org_not_allowed':
      return new AgentError(
        'permission-refused',
        'Your organization does not allow this use of Claude Code.',
        'Ask your administrator, or choose a different agent.',
      );
    case 'rate_limit':
    case 'billing_error':
      return new AgentError(
        'usage-limit',
        'Claude Code has reached a usage or billing limit.',
        'Wait for the limit to reset or check your plan, then try again.',
      );
    default:
      if (/prompt is too long/i.test(text)) {
        return new AgentError(
          'too-large',
          'The change is too large for Claude Code.',
          'Exclude some files, or choose a smaller change.',
        );
      }
      return failed(`Claude Code reported a problem (${error}).`);
  }
}

function usageOf(message: ResultMessage): AgentUsage {
  const models = Object.values(message.modelUsage);
  const sum = (count: (model: (typeof models)[number]) => number) =>
    models.reduce((total, model) => total + count(model), 0);
  return {
    inputTokens: sum(
      (model) => model.inputTokens + model.cacheReadInputTokens + model.cacheCreationInputTokens,
    ),
    outputTokens: sum((model) => model.outputTokens),
    estimatedCostUsd: message.total_cost_usd,
  };
}

function cancelled(): AgentError {
  return new AgentError('cancelled', 'The walkthrough was cancelled.', 'Start again when ready.');
}

function failed(message: string, cause?: unknown): AgentError {
  return new AgentError(
    'failed',
    message,
    'Try again. If it keeps happening, check that Claude Code works in a terminal.',
    { cause },
  );
}
