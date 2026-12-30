import { expect, test, vi } from 'vitest';
import { z } from 'zod';
import {
  AgentError,
  type AgentConnector,
  type AgentErrorCode,
  type AgentRequest,
  type ToolDefinition,
} from '../../src/core/agent/connector.ts';

/** What a scripted agent does when it runs. */
export interface AgentScript {
  /** Tool calls to make, in order. */
  calls?: { tool: string; input: unknown }[];
  /** Tools that the agent has besides those it was given. */
  extraTools?: string[];
  /** Waits until it is told to stop. */
  waitForAbort?: boolean;
  /** Fails with this error, in whatever form the agent reports it. */
  throws?: Error;
}

export interface ScriptedConnector {
  connector: AgentConnector;
  /** What the agent received: tool names, and the results of its calls. */
  seen: { tools: string[]; results: { text: string; isError: boolean }[]; aborted: boolean };
}

const SECRET = 'sk-secret-123 const password = 1';

/** The rules under "Every connector must" in contracts/agent-provider.md. */
export function testConnectorContract(
  create: (script: AgentScript) => ScriptedConnector,
  /** Whether the agent says which tools it has. If not, it may still try to call others. */
  { reportsTools }: { reportsTools: boolean },
): void {
  const echo = () => {
    const handler = vi.fn((input: unknown) =>
      Promise.resolve({ text: `got ${JSON.stringify(input)}`, isError: false }),
    );
    const tool: ToolDefinition = {
      name: 'echo',
      description: 'Repeats its input',
      schema: z.object({ value: z.string() }),
      handler,
    };
    return { tool, handler };
  };
  const request = (tools: ToolDefinition[]): AgentRequest => ({
    optionId: 'any',
    instructions: 'Instructions',
    material: 'Material',
    tools,
  });
  const run = async (connector: AgentConnector, tools: ToolDefinition[], signal?: AbortSignal) => {
    const [option] = await connector.discover();
    const chosen = { ...request(tools), optionId: option!.id };
    return connector.run(chosen, signal ?? new AbortController().signal);
  };
  const errorOf = async (work: Promise<unknown>): Promise<AgentError> => {
    const error: unknown = await work.then(
      () => undefined,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(AgentError);
    return error as AgentError;
  };

  test('gives the agent exactly the requested tools, and passes on their results', async () => {
    const { tool, handler } = echo();
    const { connector, seen } = create({ calls: [{ tool: 'echo', input: { value: 'x' } }] });
    await run(connector, [tool]);
    expect(seen.tools).toEqual(['echo']);
    expect(handler.mock.calls[0]?.[0]).toEqual({ value: 'x' });
    expect(seen.results).toEqual([{ text: 'got {"value":"x"}', isError: false }]);
  });

  test('passes on refusals, so the agent can correct itself', async () => {
    const { tool } = echo();
    tool.handler = () => Promise.resolve({ text: 'Try again', isError: true });
    const { connector, seen } = create({ calls: [{ tool: 'echo', input: { value: 'x' } }] });
    await run(connector, [tool]);
    expect(seen.results).toEqual([{ text: 'Try again', isError: true }]);
  });

  test.runIf(!reportsTools)('answers calls to any other tool with an error', async () => {
    const { tool, handler } = echo();
    const { connector, seen } = create({ extraTools: ['Bash'] });
    await run(connector, [tool]);
    expect(seen.results).toEqual([{ text: 'There is no tool named "Bash".', isError: true }]);
    expect(handler).not.toHaveBeenCalled();
  });

  test.runIf(reportsTools)('stops when the agent has any other tool', async () => {
    const { tool, handler } = echo();
    const { connector } = create({
      extraTools: ['Bash'],
      calls: [{ tool: 'echo', input: { value: 'x' } }],
    });
    expect(await errorOf(run(connector, [tool]))).toMatchObject({
      code: 'failed' satisfies AgentErrorCode,
    });
    expect(handler).not.toHaveBeenCalled();
  });

  test('stops when cancelled, before or during the run', async () => {
    const { tool } = echo();
    const { connector, seen } = create({ waitForAbort: true });
    const controller = new AbortController();
    const running = errorOf(run(connector, [tool], controller.signal));
    await vi.waitFor(() => expect(seen.tools).toEqual(['echo']));
    controller.abort();
    expect((await running).code).toBe('cancelled');
    expect(seen.aborted).toBe(true);

    const unused = create({});
    expect((await errorOf(run(unused.connector, [tool], AbortSignal.abort()))).code).toBe(
      'cancelled',
    );
    expect(unused.seen.tools).toEqual([]);
  });

  test('turns any failure into an AgentError without its details', async () => {
    const { tool } = echo();
    const { connector } = create({ throws: new Error(SECRET) });
    const error = await errorOf(run(connector, [tool]));
    expect(error.code).toBe('failed');
    expect(error.whatToDo).not.toBe('');
    expect(`${error.message} ${error.whatToDo}`).not.toContain('sk-secret');
    expect(`${error.message} ${error.whatToDo}`).not.toContain('password');
  });
}
