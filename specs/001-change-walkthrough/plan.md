# Implementation Plan: Change Walkthrough

**Branch**: `main` (no feature branch, as the constitution allows) | **Date**: December 2026 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/001-change-walkthrough/spec.md`

## Summary

A VS Code extension that explains a set of Git changes as an ordered walkthrough, shown in a panel with a
GitHub-style diff in each step.

An editor-independent core reads the diff, splits it into numbered blocks, and gives an AI agent four
limited tools: two to read code in the repository, and two to submit an outline and steps. The core checks
everything the agent submits before the panel shows it. Claude Code and VS Code models connect through one
small interface, so both follow the same rules.

## Technical Context

**Language/Version**: TypeScript 7 in strict mode, running on VS Code's built-in Node.js

**Primary Dependencies**: Claude Agent SDK (without its bundled Claude Code), `gitdiff-parser`, Zod 4, Shiki,
and Preact

**Storage**: JSON files in VS Code's local storage folder for the workspace

**Testing**: Vitest for the core, connectors, and panel; `@vscode/test-cli` for a few tests inside VS Code,
on this computer run only by the project owner or at their request. A GitHub Actions workflow,
`.github/workflows/tests.yml`, runs both on Windows, macOS, and Linux for every pull request and every
change to `main`.

**Target Platform**: VS Code 1.105 or later on Windows, macOS, and Linux. Not VS Code for the Web, which
cannot run Git or Claude Code.

**Project Type**: Desktop editor extension

**Performance Goals**: For 500 changed lines, outline within 45 seconds and completion within 2 minutes.
Saved walkthroughs open within 2 seconds.

**Constraints**: Read-only; nothing outside the repository or ignored by Git is sent; no telemetry; package
under 10 MB

**Scale/Scope**: Up to 10,000 changed lines by default, one developer, two panel screens, five commands

Nothing is left to clarify. The performance goals are unproven until the trial in
[research.md](./research.md) (R12).

## Constitution Check

*Checked before research and again after design. Result both times: pass, with no exceptions.*

| Principle | How the design meets it |
|---|---|
| I. Grounded in the Diff | Agents refer to numbered blocks, and the core checks references, coverage, and source quotes (R4, R5) |
| II. The Reviewer Stays in Control | No editing or command tools exist; Git runs without taking optional locks (R2, R6). Steps can be opened in any order. |
| III. Portable Core | `src/core` is compiled without VS Code's types, so importing its API fails the build. Agents connect through one interface. |
| IV. Private and Transparent | The start screen shows the agent and content before sending. No telemetry. Ignored files are refused by the tools themselves. |
| V. Tested Without a Live Model | Tests use scripted agents and recorded tool calls, including malformed and incorrect ones |
| VI. Simple, Root-Cause Engineering | Each dependency has a requirement and an alternative recorded in research.md |

**Other constraints**: the panel has a strict content security policy and escapes all text (R8). Git never
runs through a shell (R6).

## Project Structure

### Documentation (this feature)

```text
specs/001-change-walkthrough/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── agent-provider.md
│   ├── agent-tools.md
│   └── extension-surface.md
└── tasks.md              # created later by /speckit-tasks
```

### Source Code (repository root)

```text
src/
├── core/                 # no VS Code API and no agent-specific code
│   ├── git/              # running Git, building change sets, file access rules
│   ├── walkthrough/      # model, outline and step checks, fingerprints
│   ├── agent/            # connector interface, instructions, tools
│   └── store/            # saving and loading walkthroughs
├── agents/
│   ├── claude-code/      # connector and prompt look-back
│   └── vscode-model/     # connector
├── extension/            # activation, commands, panel host, opening comparisons
└── panel/                # Preact user interface

tests/
├── core/
├── agents/               # shared connector tests with a scripted agent
├── panel/
├── extension/            # runs inside VS Code
└── fixtures/             # sample repositories and recorded tool calls

scripts/
└── trial.ts              # the live trial in R12; run by hand, never by the tests
```

**Structure Decision**: One package with separate folders. A separate compiler configuration for `src/core`
enforces the boundary, without the overhead of several packages while VS Code is the only editor.

## Build Order

1. **Core and trial**: change sets, checks, tools, and the Claude Code connector, run from the command line.
   Review the trial results before continuing.
2. **Story 1**: the panel for uncommitted changes. This is the first usable version.
3. **Story 2**: branches and commits.
4. **Story 3**: VS Code models. Try the connector early with a real model if one is available.
5. **Story 4**: finding prompts.
6. **Story 5**: saving and reopening.

## Risks

| Risk | Response |
|---|---|
| Walkthroughs take longer than the targets | Measure in the trial before building the panel. Options are a faster model, less lookup, or new targets agreed in the spec. |
| Installed Claude Code versions differ | Check the version and ask the developer to update |
| VS Code models follow the tools less reliably, or each lookup uses quota | Return clear errors, ask for several steps per reply, and test with a real model before Story 3 is called done |
| How a published package may use Claude Code and its SDK | Wait for Anthropic's answer before a packaged release (R11) |

## Spec Change (approved December 2026)

Research showed that VS Code models can look up code through the same limited tools as Claude Code. FR-006
said the start screen shows "whether the agent looks up related unchanged code itself or receives
code chosen by the extension", which would now always be the first. It now reads:

> Before sending anything, the system MUST show the agent to be used, the files to be included, the size of
> the change, and that the agent can look up related unchanged code in the repository.

The project owner approved this change, and `spec.md` has been updated.

## Complexity Tracking

No constitution violations to justify.
