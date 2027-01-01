import type { z } from 'zod';
import { WalkthroughError } from '../errors.ts';

// The rules for connectors are in contracts/agent-provider.md.

/** The one interface through which the core uses an agent. */
export interface AgentConnector {
  readonly kind: 'claude-code' | 'vscode-model';

  /** Lists usable agents. Sends nothing to a model. */
  discover(): Promise<AgentOption[]>;

  /** Runs one walkthrough. Resolves when the agent finishes. Rejects only with AgentError. */
  run(request: AgentRequest, signal: AbortSignal): Promise<AgentUsage>;

  /**
   * Finds the developer's own prompts behind uncommitted changes. Reads only this machine, and
   * sends nothing to a model. Left out by connectors that cannot do this.
   */
  findPrompts?(query: PromptQuery): Promise<FoundPrompt[]>;
}

export interface ChangedCode {
  /** From the repository root. */
  path: string;
  addedLines: string[];
}

export interface PromptQuery {
  repoRoot: string;
  changes: ChangedCode[];
  /** Time of the last commit, if there is one. */
  since?: Date;
}

export interface FoundPrompt {
  id: string;
  conversationId: string;
  conversationTitle: string;
  time: Date;
  text: string;
  /** False if no edit was recognized. The prompt is recent, and its conversation used a changed file. */
  ledToEdit: boolean;
}

export interface AgentOption {
  id: string;
  label: string;
  inputTokenLimit: number;
  /** For example: not installed, or too old. */
  unavailable?: AgentError;
}

export interface AgentRequest {
  optionId: string;
  /** Sent as a system prompt, or as the first message if unsupported. */
  instructions: string;
  /** The numbered diff, commit messages, and background. */
  material: string;
  tools: ToolDefinition[];
}

export interface ToolDefinition {
  name: string;
  description: string;
  schema: z.ZodObject;
  /** Checks its own input, so connectors can pass on whatever the agent sent. */
  handler: (input: unknown, signal?: AbortSignal) => Promise<ToolResult>;
}

export interface ToolResult {
  text: string;
  isError: boolean;
}

/** Something the agent looked up. Reported only when it was allowed to. */
export type Lookup = { kind: 'file'; path: string } | { kind: 'search' };

export interface AgentUsage {
  /** How many times the model was asked. Some plans count these. */
  requests?: number;
  inputTokens?: number;
  outputTokens?: number;
  estimatedCostUsd?: number;
}

export type AgentErrorCode =
  | 'not-installed'
  | 'outdated'
  | 'not-signed-in'
  | 'permission-refused'
  | 'usage-limit'
  | 'too-large'
  | 'no-tool-support'
  | 'cancelled'
  | 'failed';

export class AgentError extends WalkthroughError {
  readonly code: AgentErrorCode;

  constructor(code: AgentErrorCode, message: string, whatToDo: string, options?: ErrorOptions) {
    super(message, whatToDo, options);
    this.name = 'AgentError';
    this.code = code;
  }
}
