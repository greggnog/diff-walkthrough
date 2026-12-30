# Contract: Agent Connector

The one interface through which the core uses an agent. The core owns it, and each kind of agent
implements it.

```ts
interface AgentConnector {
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

interface PromptQuery {
  repoRoot: string;
  changes: { path: string; addedLines: string[] }[];
  since?: Date;               // time of the last commit, if there is one
}

interface FoundPrompt {
  id: string;
  conversationId: string;
  conversationTitle: string;
  time: Date;
  text: string;
  ledToEdit: boolean;         // false if no edit was recognized; offered, but not selected
}

interface AgentOption {
  id: string;
  label: string;
  inputTokenLimit: number;
  unavailable?: AgentError;   // for example: not installed, or too old
}

interface AgentRequest {
  optionId: string;
  instructions: string;       // sent as a system prompt, or as the first message if unsupported
  material: string;           // the numbered diff, commit messages, and background
  tools: ToolDefinition[];    // name, description, schema, and handler, all supplied by the core
}

interface AgentUsage {
  requests?: number;          // some plans count these
  inputTokens?: number;
  outputTokens?: number;
  estimatedCostUsd?: number;
}

class AgentError extends Error {
  code: 'not-installed' | 'outdated' | 'not-signed-in' | 'permission-refused'
      | 'usage-limit' | 'too-large' | 'no-tool-support' | 'cancelled' | 'failed';
  whatToDo: string;           // shown to the developer (FR-030)
}
```

## Size limit

The core works out whether a change fits, using one estimate for every agent: one token for every 3
characters of `material`, with a quarter of `inputTokenLimit` kept free for instructions, lookups, and
answers. The estimate is meant to be high, so a change is refused before sending instead of failing
partway. The trial (research.md, R12) checks both numbers. If an agent still reports that the input is too
large, the connector returns `too-large`.

## Finding prompts

The extension asks every connector that has `findPrompts`, whichever agent will write the walkthrough. For
example, prompts from Claude Code can be used with a VS Code model, once the developer has checked them.

## Every connector must

1. Give the agent exactly the tools in the request. If the agent reports that it has any others, stop with
   `failed`. VS Code models report no tools and only have what we send, so a call to an unknown tool is
   answered with an error.
2. Stop sending when `signal` is aborted.
3. Turn every failure into an `AgentError`, without credentials or code in the message.
4. Pass the same shared connector tests, which use a scripted agent instead of a live one.

## Error sources

| Code | Claude Code | VS Code models |
|---|---|---|
| `not-signed-in` | `authentication_failed` | Not applicable |
| `permission-refused` | `oauth_org_not_allowed` | `NoPermissions` |
| `usage-limit` | `rate_limit`, `billing_error` | `Blocked` |
| `failed` | Any other error | `NotFound` and any other error |
