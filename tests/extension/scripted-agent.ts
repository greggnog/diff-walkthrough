import { strict as assert } from 'node:assert';
import * as vscode from 'vscode';
import type { AgentConnector } from '../../src/core/agent/connector.ts';
import type { TestAccess } from '../../src/extension/extension.ts';

export async function until<T>(description: string, find: () => T | undefined | false): Promise<T> {
  const end = Date.now() + 10_000;
  for (;;) {
    const found = find();
    if (found) return found;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${description}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

export const findTab = (matches: (input: unknown) => boolean) =>
  vscode.window.tabGroups.all.flatMap((group) => group.tabs).find((tab) => matches(tab.input));
export const findPanel = () =>
  findTab(
    (input) =>
      input instanceof vscode.TabInputWebview && input.viewType.endsWith('diffWalkthrough'),
  );

/** Starts the extension with an agent that answers at once with one step for all changes. */
export async function useScriptedAgent(onRun: () => void): Promise<TestAccess> {
  const extension = vscode.extensions.all.find(({ id }) => id.endsWith('.diff-walkthrough'));
  assert.ok(extension, 'The extension is installed');
  const access = (await extension.activate()) as TestAccess;
  const connector: AgentConnector = {
    kind: 'claude-code',
    discover: () => Promise.resolve([{ id: 'a', label: 'Scripted', inputTokenLimit: 200_000 }]),
    run: async ({ material, tools }) => {
      onRun();
      const ids = new Set([...material.matchAll(/^(C\d+)\.\d+ /gm)].map((match) => match[1]!));
      const call = (name: string, input: unknown) =>
        tools.find((tool) => tool.name === name)!.handler(input);
      await call('submit_outline', {
        purpose: 'Purpose',
        orderReason: 'Order',
        steps: [{ id: 's1', title: 'All', refs: [...ids].map((blockId) => ({ blockId })) }],
      });
      await call('submit_step', {
        id: 's1',
        before: 'Old.',
        after: 'New.',
        why: { text: 'Reason.' },
        doubleCheck: [],
      });
      return {};
    },
  };
  access.setConnectors([connector]);
  return access;
}
