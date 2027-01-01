import { WalkthroughError } from '../errors.ts';
import { countIncludedLines, type Review } from '../git/change-set.ts';
import { createFileAccess } from '../git/file-access.ts';
import type { RunGit } from '../git/run-git.ts';
import type { SourceCheck } from '../walkthrough/check-step.ts';
import type { Background, Walkthrough } from '../walkthrough/model.ts';
import { WalkthroughSession } from '../walkthrough/session.ts';
import {
  AgentError,
  type AgentConnector,
  type AgentOption,
  type AgentUsage,
  type Lookup,
  type ToolDefinition,
} from './connector.ts';
import { buildMaterial, INSTRUCTIONS } from './instructions.ts';
import { createLookupTools } from './lookup-tools.ts';

export const DEFAULT_MAX_CHANGED_LINES = 10_000;

// Explained under "Size limit" in contracts/agent-provider.md. Both are checked in the trial (R12).
const CHARACTERS_PER_TOKEN = 3;
const SHARE_FOR_MATERIAL = 0.75;

export interface CreateOptions {
  git: RunGit;
  review: Review;
  background: Background;
  connector: AgentConnector;
  agent: AgentOption;
  maxChangedLines?: number;
  signal: AbortSignal;
  onUpdate?: (walkthrough: Walkthrough) => void;
  onLookup?: (lookup: Lookup) => void;
}

export interface CreateResult {
  walkthrough: Walkthrough;
  reasonSources: Record<SourceCheck, number>;
  usage?: AgentUsage;
  /** Why the walkthrough is incomplete. Steps that were finished before the problem are kept. */
  error?: AgentError;
}

export interface ReviewSize {
  changedLines: number;
  estimatedTokens: number;
  tokenLimit: number;
  tooLarge: boolean;
}

export const estimateTokens = (text: string): number =>
  Math.ceil(text.length / CHARACTERS_PER_TOKEN);

/** How much of the agent's input limit the changes may use. */
export const materialTokenLimit = (agent: AgentOption): number =>
  Math.floor(agent.inputTokenLimit * SHARE_FOR_MATERIAL);

export function measure(
  review: Review,
  material: string,
  agent: AgentOption,
  maxChangedLines = DEFAULT_MAX_CHANGED_LINES,
): ReviewSize {
  const changedLines = countIncludedLines(review.changeSet);
  const estimatedTokens = estimateTokens(material);
  const tokenLimit = materialTokenLimit(agent);
  const tooLarge = changedLines > maxChangedLines || estimatedTokens > tokenLimit;
  return { changedLines, estimatedTokens, tokenLimit, tooLarge };
}

/** Creates a walkthrough. Throws before sending anything if there is nothing to send, or too much. */
export async function createWalkthrough(options: CreateOptions): Promise<CreateResult> {
  const { git, review, background, connector, agent, signal, onUpdate } = options;
  const maxChangedLines = options.maxChangedLines ?? DEFAULT_MAX_CHANGED_LINES;
  if (agent.unavailable) throw agent.unavailable;

  const material = buildMaterial(review, background);
  const size = measure(review, material, agent, maxChangedLines);
  if (size.changedLines === 0) throw nothingToExplain(review);
  if (size.tooLarge) {
    throw new AgentError(
      'too-large',
      `The change is too large: ${size.changedLines} changed lines, about ${size.estimatedTokens} tokens. ` +
        `The limit is ${maxChangedLines} lines, and ${size.tokenLimit} tokens for ${agent.label}.`,
      'Exclude some files, or choose a smaller change. Nothing was sent.',
    );
  }

  const files = await createFileAccess(git, review, signal);
  const session = new WalkthroughSession({
    changeSet: review.changeSet,
    background,
    agent: { kind: connector.kind, model: agent.label },
    files,
    onUpdate,
  });
  // A tool that breaks ends the run. Otherwise the agent would see the error, and the developer would not.
  const stopRun = new AbortController();
  let toolError: AgentError | undefined;
  const tools = [...createLookupTools(files, options.onLookup), ...session.tools].map(
    (tool): ToolDefinition => ({
      ...tool,
      handler: async (input, toolSignal) => {
        try {
          return await tool.handler(input, toolSignal);
        } catch (cause) {
          if (!signal.aborted) toolError ??= toToolError(tool.name, cause);
          stopRun.abort();
          throw cause;
        }
      },
    }),
  );
  session.start();
  try {
    const usage = await connector.run(
      {
        optionId: agent.id,
        instructions: INSTRUCTIONS,
        material,
        tools,
      },
      AbortSignal.any([signal, stopRun.signal]),
    );
    if (toolError) throw toolError;
    session.end();
    const { walkthrough, reasonSources } = session;
    if (walkthrough.state === 'complete') return { walkthrough, reasonSources, usage };
    return {
      walkthrough,
      reasonSources,
      usage,
      error: new AgentError(
        'failed',
        `${agent.label} finished without creating a walkthrough.`,
        'Try again, or choose a different agent or a smaller change.',
      ),
    };
  } catch (error) {
    if (!(error instanceof AgentError)) {
      session.stop();
      throw error;
    }
    // A problem after the last step was accepted does not affect the walkthrough.
    const isFinished = session.isFinished;
    session.stop();
    const { walkthrough, reasonSources } = session;
    return { walkthrough, reasonSources, ...(!isFinished && { error: toolError ?? error }) };
  }
}

function toToolError(name: string, cause: unknown): AgentError {
  const known = cause instanceof WalkthroughError;
  return new AgentError(
    'failed',
    known ? cause.message : `The extension could not run its own tool "${name}".`,
    known ? cause.whatToDo : 'Try again. If it keeps happening, report it as a bug.',
    { cause },
  );
}

function nothingToExplain(review: Review): WalkthroughError {
  if (review.changeSet.files.length === 0) {
    return new WalkthroughError('There are no changes to review.', 'Choose a different change.');
  }
  return new WalkthroughError(
    'There are no changed lines to explain.',
    'Include at least one file that has changed lines. Binary files, submodules, and renames have none.',
  );
}
