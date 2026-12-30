import { vi } from 'vitest';
import { type AgentConnector, type AgentRequest } from '../../src/core/agent/connector.ts';
import { readUncommitted, type Review, type ReviewOptions } from '../../src/core/git/change-set.ts';
import { createGit } from '../../src/core/git/run-git.ts';
import type { SavedWalkthrough } from '../../src/core/store/walkthrough-store.ts';
import { type ExtensionMessage } from '../../src/extension/messages.ts';
import {
  ReviewController,
  type OpenRequest,
  type RunSummary,
} from '../../src/extension/review-controller.ts';
import { sampleRepo } from '../fixtures/sample-repo.ts';

export type Call = (tool: string, input: unknown) => Promise<unknown>;
export type Script = (call: Call, signal: AbortSignal) => Promise<void>;

// In the sample repository: C2 is in send.ts, C3 and C4 are in upload.ts, and C5 is retry.ts.
export const outline = {
  purpose: 'Retries uploads.',
  orderReason: 'Helper first.',
  steps: [
    { id: 's1', title: 'Add a helper', refs: [{ blockId: 'C5' }] },
    { id: 's2', title: 'Use it', refs: [{ blockId: 'C2' }, { blockId: 'C3' }, { blockId: 'C4' }] },
  ],
};
export const explain = (id: string) => ({
  id,
  before: 'Old.',
  after: 'New.',
  why: { text: 'Reason.' },
  doubleCheck: [],
});
export const complete: Script = async (call) => {
  await call('submit_outline', outline);
  await call('submit_step', explain('s1'));
  await call('submit_step', explain('s2'));
};

type Save = (saved: SavedWalkthrough, isUpdate: boolean) => Promise<void>;

export async function setUp(
  script: Script = complete,
  maxChangedLines = 1000,
  readReview: (options: ReviewOptions) => Promise<Review> = readUncommitted,
  findPrompts?: NonNullable<AgentConnector['findPrompts']>,
  saveReview: Save = () => Promise.resolve(),
) {
  const repoRoot = sampleRepo();
  const runGit = createGit(repoRoot);
  const read = () => readReview({ git: runGit, repoRoot });
  const run = vi.fn(async (request: AgentRequest, signal: AbortSignal) => {
    await script(
      (name, input) => request.tools.find((tool) => tool.name === name)!.handler(input, signal),
      signal,
    );
    return {};
  });
  const discover = vi.fn(() =>
    Promise.resolve([{ id: 'a', label: 'Scripted', inputTokenLimit: 200_000 }]),
  );
  const onAgentChosen = vi.fn();
  const onPromptSearchFailed = vi.fn();
  const onFinished = vi.fn<(summary: RunSummary) => void>();
  const connector: AgentConnector = {
    kind: 'vscode-model',
    discover,
    run,
    ...(findPrompts && { findPrompts }),
  };
  const posted: ExtensionMessage[] = [];
  const open = vi.fn<(request: OpenRequest) => Promise<void>>(() => Promise.resolve());
  const close = vi.fn();
  const save = vi.fn(saveReview);
  const deleteSaved = vi.fn(() => Promise.resolve());
  const createNew = vi.fn(() => Promise.resolve());
  const controller = new ReviewController({
    git: runGit,
    review: await read(),
    connectors: [connector],
    maxChangedLines,
    readCurrent: async () => (await read()).changeSet,
    colorLines: () => Promise.resolve(undefined),
    open,
    post: (message) => posted.push(message),
    lastAgentId: 'b',
    onAgentChosen,
    onFinished,
    onPromptSearchFailed,
    save,
    deleteSaved,
    createNew,
    close,
  });
  const last = <T extends ExtensionMessage['type']>(type: T) =>
    posted.findLast((message) => message.type === type) as
      Extract<ExtensionMessage, { type: T }> | undefined;
  /** What the panel shows after being hidden and shown again. */
  const reload = async () => {
    await controller.handle({ type: 'ready' });
    return last('showWalkthrough')!.walkthrough;
  };
  const start = (excludedPaths = ['package-lock.json'], note = '') =>
    controller.handle({ type: 'start', agentId: 'a', excludedPaths, note, prompts: [] });
  return {
    save,
    deleteSaved,
    createNew,
    onPromptSearchFailed,
    discover,
    onAgentChosen,
    onFinished,
    repoRoot,
    controller,
    run,
    posted,
    open,
    close,
    last,
    reload,
    start,
  };
}
