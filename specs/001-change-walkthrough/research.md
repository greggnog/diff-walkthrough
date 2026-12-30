# Research: Change Walkthrough

**Date**: December 2026 | **Plan**: [plan.md](./plan.md)

"Checked" means it was confirmed from published type definitions or by running it. "Documented" means
it comes from the vendor's documentation. "To confirm" items are covered by the trial in R12.

## R1. Running Claude Code

- **Decision**: Use the Claude Agent SDK for TypeScript, pointed at the developer's own installed
  `claude` through `pathToClaudeCodeExecutable`. Do not ship the SDK's bundled copy. Before starting,
  check the installed version and ask the developer to run `claude update` if it is too old.
- **Rationale**: The SDK supports custom tools, cancellation, and reading saved conversations. Its
  bundled Windows binary is 328 MB unpacked (checked), which is too large to ship. Using the installed
  copy also uses the developer's own sign-in, which the extension never sees.
- **Risk**: The current SDK (0.3.358) is built for Claude Code 2.1.358, and the project owner's copy is
  2.1.87 (checked). The minimum version that works is to be confirmed in R12.
- **Alternatives considered**: Running `claude -p` directly needs a separate tool server process and our
  own output parsing. Calling the Anthropic API needs an API key; it is the fallback in R11.

## R2. Keeping the agent read-only and inside the repository

- **Decision**: Give the agent only our own four tools (see
  [agent-tools.md](./contracts/agent-tools.md)) and none of Claude Code's. Settings: `tools: []`,
  `permissionMode: "dontAsk"`, `allowedTools` listing only ours, `settingSources: []`,
  `strictMcpConfig: true`, `persistSession: false`. At startup, compare the tool list that Claude Code
  reports with the expected list, and stop if there is anything extra.
- **Rationale**: The built-in file tools cannot be limited to files that Git does not ignore. Our tools
  can. With no editing or command tool available, instructions hidden in the code have nothing to use.
  `tools: []` removes all built-in tools (documented).
- **Sign-in**: `settingSources: []` also ignores a sign-in that the developer set up in their own Claude Code
  settings, such as `apiKeyHelper` or a cloud provider under `env`. Confirmed in December 2026 with a fake server. The
  extension therefore reads only those entries from the developer's own `settings.json` and passes them on. `env` goes
  through the environment, because arguments are visible to other programs. Hooks, plugins, and instructions are still
  left out. Settings in the repository are never read, because the changes under review could contain them. Settings
  that an organization manages always apply.
- **Alternatives considered**: Allowing the built-in read tools with deny rules is easy to get wrong. A
  sandbox differs by operating system.

## R3. One design for both kinds of agent

- **Decision**: The core owns the instructions, the four tools, and all checks. An agent connector only
  passes messages and tool calls back and forth
  ([agent-provider.md](./contracts/agent-provider.md)). The agent delivers its work by calling
  `submit_outline` once and `submit_step` for each step.
- **Rationale**: VS Code models also support tool calls, along with `maxInputTokens` and `countTokens`
  (checked). Both kinds of agent can therefore look up related code through the same limited tools.
  Delivering through tool calls also gives us an outline first, steps that arrive one at a time, and a
  way to return errors for the agent to correct.
- **Consequence**: The spec assumed that VS Code models could only receive code chosen by the extension.
  That is no longer so, and FR-006 was updated to match (see plan.md).
- **Limits**: VS Code models have no system message (documented), so instructions go in the first user
  message. Extensions cannot tell in advance whether a model supports tools (checked: the setting is only
  visible to model providers), so a model that never calls a tool gets a clear error.
- **Which models are listed** (checked in VS Code 1.145.2): Copilot also publishes copies of some models for
  its own small tasks, with IDs such as `copilot-utility-small`. They are marked as not selectable, but that
  mark is not passed to extensions, so the connector leaves them out by ID. The chat window also shows
  models that the developer's plan does not include. Extensions do not get those.
- **Reserved models** (checked): without a plan that includes it, `gpt-5.6-luna` is listed under its normal
  ID but refused for extensions. It cannot be recognized beforehand, so the error explains it.
- **Copilot's Auto** (found in the first live run): it chooses a model from the text of the last user
  message, and fails if that message has only tool results. The connector therefore sends a short text
  message after each round of results. Auto used `gpt-6-luna`.
- **Alternatives considered**: One structured response at the end cannot show steps early. A separate
  request per step repeats the context and costs more.

## R4. Making code references reliable

- **Decision**: Split the diff into numbered blocks of adjacent changed lines (`C1`, `C2`, ...). The agent
  refers to blocks, or to line ranges inside them, and never to file line numbers. The core accepts an
  outline only if every reference exists and no changed line is used twice. Lines left over are reported
  to the agent up to two times, and then listed as not covered.
- **Rationale**: Models often get line numbers wrong. With block IDs, coverage is simple set arithmetic,
  so SC-001 and SC-002 can be guaranteed by code instead of depending on the agent.
- **Alternatives considered**: File and line numbers; quoting code and searching for it.

## R5. Checking stated reasons

- **Decision**: A reason is either `inferred` or names a source with a short quote. The core looks for the
  quote in that commit message, file, note, or prompt. If it is not there, the reason is shown as
  inferred.
- **Rationale**: Meets FR-018 without trusting the agent's own labels.

## R6. Reading changes from Git

- **Decision**: Run the `git` program directly with argument lists, never through a shell. Use the path
  found by VS Code's built-in Git extension.
  - Always set `GIT_OPTIONAL_LOCKS=0`, `core.quotePath=false`, and `core.fsmonitor=false`, and pass
    `--no-ext-diff --no-textconv`.
  - Uncommitted: `git diff HEAD -M`, plus untracked files from
    `git ls-files --others --exclude-standard`.
  - Branch: diff from `git merge-base <base> <branch>` to the branch.
  - Unresolved conflicts: found with `git ls-files --unmerged`, and refused before anything is sent.
  - Submodules: listed as not covered, and never opened.
  - Linked folders: Git for Windows lists the files inside them (checked), even when they are outside the
    repository. These files are listed as not covered, and never read.
  - Commit: diff from its first parent. A first commit is compared with the empty tree.
- **Rationale**: These options stop Git from updating the index and from running programs configured in
  the repository. Untracked files are read directly because `git add -N` would change the index.
- **Workspace trust**: The extension is disabled in untrusted workspaces.

## R7. Parsing diffs

- **Decision**: `gitdiff-parser` (MIT, 14 KB, no dependencies).
- **Rationale**: Checked with a rename, a non-English file name, a deletion, a binary file, a missing final
  newline, and added lines that start with `---` and `+++`. It handled all of them.
- **Correction (December 2026)**: Later tests found that it adds a tab to file names with spaces, calls empty
  new files modified, and can miss that a file is binary. It is therefore used only for the changed lines.
  File names, kinds, and binary files come from Git's own output (`--patch-with-raw -z`).
- **Alternatives considered**: `parse-diff` reported "No newline at end of file" as a changed line in the
  same test, which would break coverage counting. `diff2html` is 2.4 MB and draws its own HTML.

## R8. Showing the walkthrough

- **Decision**: A webview panel built with Preact, drawing our own single-column diff. Shiki adds syntax
  colors in the extension, and sends colored text pieces as data, never as HTML. Files over 5,000 lines
  are shown without colors.
- **Rationale**: Preact is small, updates single steps as they arrive, and escapes text by default, which
  the constitution requires. Security policy: `default-src 'none'`, with scripts allowed by nonce only and
  no network access. Agent text is shown as plain text with inline code only, so it cannot add links.
- **Accessibility**: Diffs are tables with text labels for added and removed lines, not only color. VS
  Code's theme colors are used, including high contrast.
- **Alternatives considered**: Plain DOM code needs our own update logic. React is larger for no benefit
  here. VS Code's diff editor cannot be embedded in a webview.

## R9. Finding the developer's prompts

- **Decision**: Use the SDK's `listSessions` and `importSessionToStore` on the 20 newest conversations that were
  started in the repository, or in a folder above or inside it. Select the prompts that led to an edit of a
  changed file after the last commit. Also offer the other prompts sent since then, and those from conversations
  that only used a changed file, but do not select them.
- **Why `importSessionToStore`**: it gives the whole conversation to a store kept in memory; nothing is
  copied to disk. `getSessionMessages` leaves out everything before the conversation was last summarized,
  which in a trial on this project hid the prompt behind the current changes. The function is marked alpha,
  so try it again whenever the SDK is upgraded.
- **What counts as an edit**: a tool call with a changed file's path and new text, or a shell command that
  contains a changed file's name and at least half of one of its added lines (15 characters or more).
- **Changed while building it** (December 2026): the first plan covered only `Edit` and `Write`, prompts sent after the
  last commit, and conversations started in the repository itself. In this project that would have found
  nothing: most edits were shell commands, the conversation was started one folder up, and prompts such
  as "commit, then start the next story" were sent before the commit. Prompts are often just "yes", which
  is why the others are offered.
- **Rationale**: Checked on this project: messages include timestamps, file edit details, and an `origin`.
  Skill text and subagent reports also appear as "user" messages, so only text typed by the developer is
  kept, using `origin`. The transcript files are documented as an unstable format, so they are not read
  directly.
- **Limits**: Edits by subagents are not found. Commands that contain little of the new code, such as
  `sed 's/3/5/'`, are not recognized as edits, so their prompts are offered but not selected.
  The SDK does not describe the fields of saved messages, such as `origin`, so a later version may change
  them. Then no prompts are found. The note covers all of these.

## R10. Saving walkthroughs

- **Decision**: One JSON file per walkthrough in the extension's workspace storage folder (`storageUri`),
  with a format version. Each records a fingerprint of the diff, and one for each block, to detect
  outdated walkthroughs and steps.
- **Rationale**: This folder is local and outside the repository, so nothing can be committed by accident.
  Saved files contain code and prompts, so the panel says so and offers Delete and Delete All.
- **What a file contains**: the walkthrough, and the reviewed version of the included files with their diffs.
  Without that code, a walkthrough of uncommitted changes could not be shown once they change. For files that
  were left out, only the path and the number of changed lines are saved, because they may be private.
- **Safe saving**: a new file replaces the old one only when it is complete. Changes run one after the other, so
  a late save of progress cannot bring back a deleted walkthrough.
- **Limit**: the version before the change is read from Git when a comparison is opened. If Git has since removed
  that commit, only the comparison fails. Saved walkthroughs are kept until the developer deletes them.

## R11. Releasing the extension

- **Source**: published under the MIT license. It names the Claude Agent SDK as a dependency and does not include
  it. npm installs it under Anthropic's own terms.
- **Packaged extension**: a built package contains SDK code, so none is published for now. Anthropic was asked in
  December 2026 how a published extension may include the SDK and work with a developer's own Claude Code sign-in.
  A packaged release waits for the answer.
- **Alternatives if needed**: an API key supplied by the developer, Claude Code's
  [command line](https://code.claude.com/docs/en/headless) instead of the SDK, or VS Code models only.
- **VS Code models**: used through the official
  [language model API](https://code.visualstudio.com/api/extension-guides/ai/language-model), which asks for the
  user's consent. Nothing from it is included in the package.
- **Donations**: may be added later. They never unlock features or model usage.
- **Before a package is shared**: add the license notices of the libraries that it includes.

## R12. Trial before building the panel

- **Decision**: The first implementation milestone is a small command-line trial of the core and the
  Claude Code connector against real changes of about 50, 500, and 5,000 lines. It confirms:
  - the lowest Claude Code version that works, and sign-in with settings not loaded (R1, R2);
  - time to the outline and to completion (SC-004);
  - tokens and estimated cost;
  - that outlines pass the checks in R4;
  - that steps follow the order in FR-008, and that no text suggests a change is approved or safe (FR-019);
  - the token estimate in [agent-provider.md](./contracts/agent-provider.md).
- **Rationale**: Speed is the largest unknown and could change the design. The trial uses the project
  owner's quota, so it needs their approval first.
- **Size estimate**: At about 12 tokens a line, 5,000 changed lines is about 60,000 tokens. That fits a
  200,000-token model, but not a model limited to 64,000 once instructions and lookups are added.

### Results (December 2026)

One run of each size on parts of this project, with Claude Code 2.1.358 on Windows and a Pro plan:

| | Small | Medium | Large |
|---|---|---|---|
| Changed lines | 55 | 507 | 4,972 |
| Outline ready | 6.3 s | 20.6 s | 44.0 s |
| First step ready | 10.7 s | 25.5 s | 48.4 s |
| Complete | 14.6 s | 38.6 s | 96.8 s |
| Steps | 2 | 5 | 20 |
| Submissions rejected | 0 | 0 | 0 |
| Estimated tokens in the material | 1,008 | 7,558 | 84,873 |
| Input tokens, added up over all requests | 29,919 | 93,120 | 483,341 |
| Output tokens | 1,805 | 4,859 | 13,064 |
| Cost at API prices, as estimated by the SDK | $0.11 | $0.25 | $1.40 |
| Share of the plan's 5-hour limit | 0.2% | 0.4% | 1.6% |

- **Targets**: every run was within SC-004, even the large one. One run per size does not show that 90% of
  attempts will be; that is measured in T073.
- **Outlines and content**: all passed the checks in R4 at the first attempt. Steps followed FR-008, and no text
  suggested approval or safety. SC-005 still needs other people's judgment.
- **Version**: 2.1.358 works and is the minimum for now, because nothing older was tried.
- **Sign-in**: a claude.ai sign-in works without loading settings. See R2 for other ways to sign in. A real cloud
  provider has not been tried.
- **Token estimate**: 5,000 lines fit easily, but the trial did not record the size of single requests, so the
  estimate itself is unconfirmed. The run in Story 3 was too small to tell, so check it in T073.
- **Fixed as a result**: quotes of one or two words were accepted as sources, a guess was mixed into a reason
  with a source, a failing tool was reported only to the agent, and a missing tool report was not noticed.
- **Known gap**: on Windows, only `claude.exe` is found automatically. For other installs, the developer sets
  `diffWalkthrough.claudePath`.

### Results with a VS Code model (December 2026)

One complete run on the sample repository (17 changed lines), with Copilot's Auto in VS Code 1.145.2:

- **Model**: Auto used `gpt-6-luna` for every request.
- **Following the tools**: the walkthrough was complete, with 2 steps and none failed. Rejected submissions
  are not logged, but 3 requests leave little room for any.
- **Speed**: outline after 2.9 s, complete after 5.6 s.
- **Quota**: 3 requests. How much of a plan's allowance that uses was not measured.
- **First attempt**: failed after the outline, because of how Auto chooses a model (see R3). Fixed.
- **Not tried**: larger changes, other models, and models from other providers than Copilot.

## R13. Development tools

- **Decision**: TypeScript, esbuild, Vitest for the core, and `@vscode/test-cli` for a few tests inside VS
  Code. Zod defines the tool inputs once, for checking and for the schemas sent to agents.
- **Rationale**: esbuild and `@vscode/test-cli` are VS Code's documented choices, and the SDK already
  requires Zod 4. Core tests run without VS Code or an agent, using recorded tool calls.
- **TypeScript 6 and 7 together**: TypeScript 7 does the type checking. `typescript-eslint` 8.78 accepts only
  versions below 6.1 (checked), so `package.json` uses the setup that Microsoft documents: the name
  `typescript` points to `@typescript/typescript6`, for tools that use the compiler's API, and
  `@typescript/native` provides TypeScript 7's `tsc`. Drop the second copy once `typescript-eslint` supports 7.
- **Linting**: ESLint and Prettier. ESLint also stops `src/core` from importing editor or agent code. Oxlint
  was considered, because it works with TypeScript 7 directly, but the ESLint setup is the more widely
  documented one.
- **Module format**: ES modules, because the Claude Agent SDK is published as one.

## R14. Security review (December 2026)

A review of the panel, the Git layer, the agent connectors, and saved files, before first use outside the
development window. It was done by the AI agent that wrote most of the code, so it does not replace an independent review.

**Fixed**

| Problem | Fix |
|---|---|
| Invisible characters, and those that reverse text, could make code look different from what it does | The panel shows them as labels, such as `U+202E` |
| VS Code turns `[text](command:...)` in a notification into a link that runs a command, and our messages can contain names from the repository | Links are taken apart before a message is shown |
| Coloring many long lines blocked the extension (9.5 s for 200 lines of 5,000 characters) | Limits on line length and total size, above which code is shown without colors |
| Checking a quote took very long on a line with a long run of spaces | The slow pattern was replaced |
| The panel's content policy did not cover form targets and base addresses | Both are blocked |

**Checked, and no change needed**: the agent's tools and the check of them at startup (R2); that paths from the agent
and the panel are only used if they match known files; that links cannot lead outside the repository; that Git runs
without a shell, and that names cannot be read as options; that repository settings cannot choose which program runs
as Claude Code; that the panel never inserts text as HTML; that saved files are checked before use; and that the
log and error messages contain no code or credentials.

**Accepted risks**

- The agent can look up any file that Git tracks, including secrets that were committed. The README says so.
- Text in the code can try to influence the explanations. The agent has no tools to do harm with, but a misleading
  explanation is possible, which is why each step shows its code.
- `npm audit` reports no problems in what is shipped, and 7 of moderate severity in development tools.
