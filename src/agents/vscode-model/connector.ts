import type * as vscode from 'vscode';
import { z } from 'zod';
import {
  AgentError,
  type AgentConnector,
  type AgentOption,
  type AgentRequest,
  type AgentUsage,
  type ToolDefinition,
} from '../../core/agent/connector.ts';

/** The parts of VS Code's API that are used. Passed in, so that tests can run without VS Code. */
export type ModelApi = Pick<
  typeof vscode,
  | 'lm'
  | 'CancellationTokenSource'
  | 'LanguageModelChatMessage'
  | 'LanguageModelTextPart'
  | 'LanguageModelToolCallPart'
  | 'LanguageModelToolResultPart'
>;

/** Stops a model that keeps calling tools without getting anywhere. */
const MAX_REQUESTS = 50;

/**
 * Sent after every round of tool results. Copilot's Auto chooses a model from the text of the last message,
 * and refuses a request whose last message has only tool results (see research.md, R3).
 */
const CONTINUE = 'Those are the results of your tool calls. Continue until every step is accepted.';

const JUSTIFICATION = 'To explain the code changes that you chose to review, step by step.';

/** Uses any model that VS Code offers to extensions, such as Copilot's. */
export class VsCodeModelConnector implements AgentConnector {
  readonly kind = 'vscode-model';
  readonly #api: ModelApi;

  constructor(api: ModelApi) {
    this.#api = api;
  }

  async discover(): Promise<AgentOption[]> {
    const models = (await this.#api.lm.selectChatModels()).filter(
      (model) => model.maxInputTokens > 0 && !isHelper(model),
    );
    return models.map((model) => {
      const isUnique = models.filter((other) => label(other) === label(model)).length === 1;
      return {
        id: optionId(model),
        label: isUnique ? label(model) : `${label(model)}, ${model.id}`,
        inputTokenLimit: model.maxInputTokens,
      };
    });
  }

  async run(request: AgentRequest, signal: AbortSignal): Promise<AgentUsage> {
    if (signal.aborted) throw cancelled();
    const cancellation = new this.#api.CancellationTokenSource();
    const cancel = () => cancellation.cancel();
    signal.addEventListener('abort', cancel, { once: true });
    try {
      const models = await this.#api.lm.selectChatModels();
      const model = models.find((candidate) => optionId(candidate) === request.optionId);
      if (!model) throw notFound();
      return await this.#run(model, request, cancellation.token, signal);
    } catch (error) {
      if (signal.aborted) throw cancelled();
      throw error instanceof AgentError ? error : toAgentError(error);
    } finally {
      signal.removeEventListener('abort', cancel);
      cancellation.dispose();
    }
  }

  async #run(
    model: vscode.LanguageModelChat,
    request: AgentRequest,
    token: vscode.CancellationToken,
    signal: AbortSignal,
  ): Promise<AgentUsage> {
    const { LanguageModelChatMessage, LanguageModelTextPart, LanguageModelToolCallPart } =
      this.#api;
    // VS Code has no system messages, so the instructions are the first message.
    const messages = [
      LanguageModelChatMessage.User(request.instructions),
      LanguageModelChatMessage.User(request.material),
    ];
    const tools = request.tools.map(({ name, description, schema }) => ({
      name,
      description,
      inputSchema: toInputSchema(schema),
    }));
    let hasCalledTool = false;

    for (let requests = 1; requests <= MAX_REQUESTS; requests++) {
      signal.throwIfAborted();
      const options = { justification: JUSTIFICATION, tools };
      const response = await model.sendRequest(messages, options, token);
      const reply: (vscode.LanguageModelTextPart | vscode.LanguageModelToolCallPart)[] = [];
      const calls: vscode.LanguageModelToolCallPart[] = [];
      for await (const part of response.stream) {
        if (part instanceof LanguageModelToolCallPart) {
          reply.push(part);
          calls.push(part);
        } else if (part instanceof LanguageModelTextPart && part.value !== '') {
          reply.push(part);
        }
      }
      signal.throwIfAborted();
      if (calls.length === 0) {
        if (!hasCalledTool) throw noToolSupport(model);
        return { requests };
      }
      hasCalledTool = true;
      messages.push(
        LanguageModelChatMessage.Assistant(reply),
        LanguageModelChatMessage.User(await this.#answer(calls, request.tools, signal)),
        LanguageModelChatMessage.User(CONTINUE),
      );
    }
    throw failed('The model kept calling tools without finishing.');
  }

  /** Runs the calls in order, because the outline has to be accepted before the steps. */
  async #answer(
    calls: vscode.LanguageModelToolCallPart[],
    tools: ToolDefinition[],
    signal: AbortSignal,
  ): Promise<vscode.LanguageModelToolResultPart[]> {
    const { LanguageModelToolResultPart, LanguageModelTextPart } = this.#api;
    const results: vscode.LanguageModelToolResultPart[] = [];
    for (const { callId, name, input } of calls) {
      signal.throwIfAborted();
      const tool = tools.find((candidate) => candidate.name === name);
      const { text, isError } = tool
        ? await tool.handler(input, signal)
        : { text: `There is no tool named "${name}".`, isError: true };
      // Tool results have no field for errors here, so the text has to say it.
      const answer = isError ? `Error: ${text}` : text;
      results.push(new LanguageModelToolResultPart(callId, [new LanguageModelTextPart(answer)]));
    }
    return results;
  }
}

/**
 * Copilot also lists second copies of some models for its own small tasks, such as naming branches. VS Code
 * hides them in chat, but does not tell extensions which ones they are (see research.md, R3).
 */
const isHelper = ({ vendor, id }: vscode.LanguageModelChat): boolean =>
  vendor === 'copilot' && /^copilot-(utility|dictation)/.test(id);

const optionId = ({ vendor, id }: vscode.LanguageModelChat): string => `vscode:${vendor}/${id}`;

const label = ({ name, vendor }: vscode.LanguageModelChat): string =>
  `${name} (${vendor === 'copilot' ? 'Copilot' : vendor})`;

function toInputSchema(schema: z.ZodObject): object {
  const json = z.toJSONSchema(schema, { io: 'input' });
  // Some model providers refuse this key.
  delete json.$schema;
  return json;
}

function toAgentError(error: unknown): AgentError {
  // The original message may contain code or account details, so it is only used to recognize the problem.
  const { code, name, message } = error instanceof Error ? describe(error) : describe(new Error());
  if (code === 'NoPermissions') {
    return new AgentError(
      'permission-refused',
      'Diff Walkthrough does not have permission to use this model.',
      'Try again and choose Allow when VS Code asks, or choose a different agent.',
      { cause: error },
    );
  }
  if (/only available to VS Code/i.test(message)) {
    return new AgentError(
      'permission-refused',
      'Copilot lists this model, but only lets VS Code itself use it.',
      'Choose a different agent. This model may become available with a different Copilot plan.',
      { cause: error },
    );
  }
  if (code === 'Blocked' || /quota|rate.?limit/i.test(`${name} ${message}`)) {
    return new AgentError(
      'usage-limit',
      'This model has reached a usage limit.',
      'Wait for the limit to reset, check your plan, or choose a different agent.',
      { cause: error },
    );
  }
  if (code === 'NotFound') return notFound(error);
  if (/(token|context).{0,20}(limit|length|window)|too (long|large)/i.test(message)) {
    return new AgentError(
      'too-large',
      'The change and the code that was looked up are too large for this model.',
      'Exclude some files, or choose a smaller change or a different agent.',
      { cause: error },
    );
  }
  return failed('The model stopped unexpectedly.', error);
}

/** VS Code reports problems from the model itself as "Unknown", with the real error as the cause. */
function describe(error: Error): { code: string; name: string; message: string } {
  const { code } = error as { code?: unknown };
  const cause = error.cause instanceof Error ? error.cause : undefined;
  return {
    code: typeof code === 'string' ? code : '',
    name: `${error.name} ${cause?.name ?? ''}`,
    message: `${error.message} ${cause?.message ?? ''}`,
  };
}

function notFound(cause?: unknown): AgentError {
  return new AgentError(
    'failed',
    'This model is no longer available in VS Code.',
    'Choose a different agent.',
    { cause },
  );
}

function noToolSupport(model: vscode.LanguageModelChat): AgentError {
  return new AgentError(
    'no-tool-support',
    `${label(model)} answered without using the tools it was given, so there is no walkthrough.`,
    'Choose a different agent. Some models cannot use tools.',
  );
}

function cancelled(): AgentError {
  return new AgentError('cancelled', 'The walkthrough was cancelled.', 'Start again when ready.');
}

function failed(message: string, cause?: unknown): AgentError {
  return new AgentError(
    'failed',
    message,
    'Try again. If it keeps happening, choose a different agent.',
    { cause },
  );
}
