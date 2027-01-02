# Tasks: Change Walkthrough

**Input**: [Design documents](./)

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: Included, because the constitution (principle V) requires automated tests for core logic. Writing
them before the code is suggested, not required. No automated test may call a live model.

**Organization**: Tasks are grouped by user story, so each story can be built and tested on its own.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can be done in parallel with neighboring [P] tasks (different files, no unfinished dependencies)
- **[Story]**: the user story the task belongs to (US1 to US5)
- **Owner**: a step for the project owner, because it installs something, uses their quota, or tests the UI
- `npm test` never opens VS Code. `npm run test:vscode` does, so it is run only by the owner or at their request.
- Paths are relative to the repository root. `data-model.md` and `contracts/` are in this folder.

---

## Phase 1: Setup

**Purpose**: An empty extension that builds and runs its tests

- [X] T001 Create `package.json` with the extension manifest basics (VS Code 1.105 or later, disabled in untrusted and virtual workspaces), the dependencies named in plan.md, and the `build`, `test`, `test:vscode`, `typecheck`, `lint`, `fixture`, and `trial` scripts
- [X] T002 [P] Create `.gitignore` and `.vscodeignore`, covering `node_modules/`, `dist/`, test output, and `*.vsix`
- [X] T003 [P] Create `tsconfig.base.json` (strict), `src/core/tsconfig.json` without VS Code or DOM types, `src/panel/tsconfig.json` with DOM types, and a root `tsconfig.json` for the rest, so that importing `vscode` in `src/core` fails `typecheck`
- [X] T004 **Owner**: run `npm install` in the repository root, producing `package-lock.json` (depends on T001)
- [X] T005 [P] Create `esbuild.mjs` to bundle the extension and the panel separately into `dist/`
- [X] T006 [P] Create `vitest.config.ts` and `.vscode-test.mjs`, keeping tests in `tests/extension/` out of the Vitest run
- [X] T007 [P] Create `eslint.config.mjs` and `.prettierrc.json`
- [X] T008 [P] Create `.vscode/launch.json` and `.vscode/tasks.json` so that F5 builds and runs the extension

**Checkpoint**: `npm run typecheck`, `npm test`, and `npm run build` succeed on an empty project

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The core, the Claude Code connector, and the command-line trial. There is no UI yet.

**⚠️ CRITICAL**: No user story work starts until the owner has reviewed the trial results (T028).

### Model and Git

- [X] T009 Define the types and Zod schemas in `src/core/walkthrough/model.ts` for every entity in data-model.md, applying the rules for `data-model.md` fields `ChangeSet.source`, `ChangedFile.kind`, `ChangedFile.status`, `ChangeBlock.id`, `ChangeBlock.lines`, `Background.note`, `Background.prompts`, `Walkthrough.agent`, `Walkthrough.state`, `Walkthrough.uncovered`, `Step.refs`, `Step.status`, `Step.before`, `Step.after`, `Step.why`, `Step.doubleCheck`, `Step.complexity`, `Step.architecture`, `CodeReference.blockId`, `CodeReference.from`, `CodeReference.to`, `ReasonSource.kind`, `ReasonSource.location`, and `ReasonSource.quote`
- [X] T010 [P] Implement the Git runner in `src/core/git/run-git.ts`: argument lists only, never a shell, with the environment and options in research.md R6, cancellation, and errors that say what failed and what to do
- [X] T011 [P] Create the sample repository builder in `scripts/fixture.ts`, with the contents described in quickstart.md, reusable from tests through `tests/fixtures/sample-repo.ts`
- [X] T012 Implement diff parsing and numbered blocks in `src/core/git/parse-diff.ts` using `gitdiff-parser`, applying `data-model.md` `ChangedFile.oldPath`, `ChangedFile.newPath`, `ChangedFile.kind`, `ChangeBlock.id`, `ChangeBlock.lines`, and `ChangeBlock.hash` (depends on T009)
- [X] T013 Implement change sets for uncommitted changes in `src/core/git/change-set.ts`, including staged, unstaged, and untracked files, default exclusions, submodules, refusal of unresolved conflicts, changed file content kept from the start, and `data-model.md` `ChangeSet.source`, `ChangeSet.commits`, `ChangeSet.fingerprint`, and `ChangedFile.status` (depends on T010, T012)
- [X] T014 [P] Test parsing and change sets in `tests/core/git/change-set.test.ts`: renames, deletions, binary files, non-English file names, a missing final newline, lines starting with `---` or `+++`, untracked and ignored files, submodules, unresolved conflicts, a repository with no commits, and `git status` being identical before and after

### Agent tools and checks

- [X] T015 Implement file access rules in `src/core/git/file-access.ts` as described under "Limits on both" in contracts/agent-tools.md (depends on T010)
- [X] T016 [P] Test file access in `tests/core/git/file-access.test.ts`: ignored files, deleted and renamed files in the `before` version, excluded files under their old and new paths, `..` and absolute paths, links that lead outside the repository, and the same "not available" message for each
- [X] T017 Implement `read_file` and `search_code` in `src/core/agent/lookup-tools.ts` with the limits in contracts/agent-tools.md (depends on T015)
- [X] T018 Implement outline checks in `src/core/walkthrough/check-outline.ts`: unknown blocks, invalid ranges, lines used twice, and lines left over, applying `data-model.md` `Step.id`, `Step.title`, `Step.refs`, `CodeReference.blockId`, `CodeReference.from`, and `CodeReference.to` (depends on T009)
- [X] T019 Implement step checks in `src/core/walkthrough/check-step.ts`, applying `data-model.md` `Step.before`, `Step.after`, `Step.why`, `ReasonSource.kind`, `ReasonSource.location`, and `ReasonSource.quote`, and changing a reason to inferred when its quote is not found (depends on T009, T015)
- [X] T020 Implement the walkthrough session in `src/core/walkthrough/session.ts`: the states in `data-model.md` `Walkthrough.state`, the retry limits in contracts/agent-tools.md, moving failed steps to `Walkthrough.uncovered`, cancellation, and update events (depends on T018, T019)
- [X] T021 [P] Test the checks and session in `tests/core/walkthrough/session.test.ts` with recorded tool calls in `tests/fixtures/tool-calls/`: valid, malformed, incomplete, and incorrect answers, steps sent before the outline, a second outline, failure, cancellation, and full coverage of changed lines in every case
- [X] T022 Define the connector interface and `AgentError` in `src/core/agent/connector.ts` exactly as in contracts/agent-provider.md, and build the instructions and material in `src/core/agent/instructions.ts`, keeping reviewed content separate from instructions, and stating the step order in FR-008 and the ban on approval or safety claims in FR-019 (depends on T009)
- [X] T023 Implement `src/core/agent/create-walkthrough.ts`, which joins the change set, the size limit and token estimate in contracts/agent-provider.md, tools, session, and connector, and sends nothing if the change is empty or too large (depends on T013, T017, T020, T022)
- [X] T024 [P] Test `create-walkthrough` in `tests/core/agent/create-walkthrough.test.ts` with a scripted agent, including an empty change, a change over the limit, excluded files not counting toward it, and instructions hidden in code

### Claude Code and the trial

- [X] T025 Implement the Claude Code connector in `src/agents/claude-code/connector.ts`, with the settings in research.md R2, the version check, the startup tool list check, and the error table in contracts/agent-provider.md (depends on T022)
- [X] T026 [P] Create shared connector tests in `tests/agents/connector-contract.ts` for the rules under "Every connector must", and run them for Claude Code with a scripted SDK in `tests/agents/claude-code.test.ts`
- [X] T027 Create the command-line trial in `scripts/trial.ts`, which prints the walkthrough, time to the outline and to completion, tokens, estimated cost, and rejected submissions (depends on T023, T025)
- [X] T028 **Owner approval needed, uses Claude quota**: run the trial on changes of about 50, 500, and 5,000 lines, record the results for each item in R12, including step order and approval claims, in `specs/001-change-walkthrough/research.md`, set the minimum Claude Code version in `src/agents/claude-code/connector.ts`, and agree on any changes to the targets, spec, or plan (depends on T027)

**Checkpoint**: A checked walkthrough can be created from the command line, and its speed and cost are known

---

## Phase 3: User Story 1 - Understand uncommitted changes step by step (Priority: P1) 🎯 MVP

**Goal**: Start a walkthrough of uncommitted changes in VS Code and follow it in the panel

**Independent Test**: Quickstart checks 1 to 8: every change in the sample repository is explained by a step or
listed as not covered, and `git status` is unchanged

### Implementation for User Story 1

- [X] T029 [US1] Add the `reviewUncommitted` command, its Source Control button, and all three settings to `package.json`, as in contracts/extension-surface.md, with `claudePath` not settable by a workspace
- [X] T030 [P] [US1] Define the panel message schemas in `src/extension/messages.ts`, as in contracts/extension-surface.md
- [X] T031 [P] [US1] Implement diff rows in `src/core/walkthrough/diff-rows.ts`: only the step's lines, grouped by file, with nearby unchanged lines, more lines on request, the result view, and plain code for new files
- [X] T032 [P] [US1] Test diff rows in `tests/core/walkthrough/diff-rows.test.ts`, including added files, deleted code, and a step that covers part of a block
- [X] T033 [P] [US1] Implement syntax colors in `src/extension/highlight.ts` with Shiki, returning colored text pieces as data and skipping files over 5,000 lines
- [X] T034 [US1] Implement repository selection in `src/extension/repository.ts` using VS Code's Git extension, covering no repository and several repositories
- [X] T035 [US1] Implement the panel host in `src/extension/panel-host.ts`, with the security policy in research.md R8, checks on every incoming message, and state restored when the panel is hidden and shown (depends on T030, T031, T033)
- [X] T036 [P] [US1] Build the start screen in `src/panel/start-screen.tsx`: agent, files with checkboxes, size against the limit, note, the statement that the agent can look up related code, and Start and Cancel (depends on T030)
- [X] T037 [P] [US1] Build the diff view in `src/panel/diff-view.tsx` as an accessible table with the Changes and Result switch, Show more lines, and Open in editor (depends on T030)
- [X] T038 [US1] Build the walkthrough screen in `src/panel/walkthrough-screen.tsx` and `src/panel/main.tsx`: overview, step list with status and visited marks, step text with its reason's source, collapsed complexity and architecture notes, uncovered changes, progress, and errors (depends on T036, T037)
- [X] T039 [US1] Add styles in `src/panel/styles.css` using VS Code theme colors, including high contrast and narrow panels, and keyboard and screen reader behavior in `src/panel/keyboard.ts` as in contracts/extension-surface.md (depends on T038)
- [X] T040 [P] [US1] Test the panel in `tests/panel/walkthrough-screen.test.tsx`: steps arriving without changing order, failed steps, no previous behavior, inferred reasons, hostile text shown as plain text, and keyboard movement
- [X] T041 [US1] Implement opening code in `src/extension/open-in-editor.ts`: the before-and-after comparison through read-only documents, and the real file when it exists, only on request
- [X] T042 [US1] Implement out-of-date checks in `src/core/walkthrough/outdated.ts`, comparing `data-model.md` `ChangeBlock.hash` and `ChangeSet.fingerprint`, and run them on file changes, during creation as well as after, in `src/extension/watch-changes.ts`
- [X] T043 [P] [US1] Test out-of-date checks in `tests/core/walkthrough/outdated.test.ts`, including an unrelated edit that only moves the reviewed lines, and an edit during creation
- [X] T044 [US1] Connect everything in `src/extension/extension.ts`: the command, start screen, creation, cancellation, visited steps in `data-model.md` `Walkthrough.progress`, and error messages (depends on T029, T034, T035, T039, T041, T042)
- [X] T045 [P] [US1] Write tests that run inside VS Code in `tests/extension/review-uncommitted.test.ts` with a scripted agent: the command opens the panel, nothing is sent before Start, and a comparison opens on request. **Owner**: run them with `npm run test:vscode`, or ask for them to be run, because they open a VS Code window
- [X] T046 [US1] **Owner**: complete checks 1 to 8 in `specs/001-change-walkthrough/quickstart.md`, and fix what they find

**Checkpoint**: First usable version. Stop here and use it on real changes before continuing.

---

## Phase 4: User Story 2 - Review a branch or a commit (Priority: P2)

**Goal**: The same walkthrough for a branch against its base, or for one commit

**Independent Test**: Quickstart check 9, and a single commit from the sample repository: each walkthrough covers
exactly the expected changes, without checking anything out

### Implementation for User Story 2

- [X] T047 [US2] Add branch and commit change sets to `src/core/git/change-set.ts`, as in research.md R6, including commit messages in `data-model.md` `ChangeSet.commits`, first commits, and merge commits
- [X] T048 [P] [US2] Implement the suggested base branch and lists of branches and commits in `src/core/git/refs.ts`
- [X] T049 [P] [US2] Test both in `tests/core/git/branch-commit.test.ts`: a base that has moved on, a first commit, a merge commit, no changes, and names that look like Git options
- [X] T050 [US2] Make lookups, quote checks, and Show more lines read from the reviewed commit instead of the working folder in `src/core/git/file-access.ts`, with cases added to `tests/core/git/file-access.test.ts`
- [X] T051 [US2] Add the `reviewBranch` and `reviewCommit` commands to `package.json`, with their pickers in `src/extension/pick-source.ts` (depends on T047, T048)
- [X] T052 [US2] Show the source, the merge commit notice, and commit messages as reasons in `src/panel/walkthrough-screen.tsx`, and offer only the comparison for code that is not checked out in `src/extension/open-in-editor.ts` (depends on T051)
- [X] T053 [US2] **Owner**: complete check 9 in `specs/001-change-walkthrough/quickstart.md`, and review one commit

**Checkpoint**: Uncommitted changes, branches, and commits all work

---

## Phase 5: User Story 3 - Use an AI model available in VS Code (Priority: P2)

**Goal**: The same walkthrough with a model such as Copilot's

**Independent Test**: Quickstart check 10 with Claude Code unavailable: the walkthrough passes the same checks

### Implementation for User Story 3

- [X] T054 [US3] Implement the connector in `src/agents/vscode-model/connector.ts`: listing models and their limits, the tool call loop, consent, and the error table in contracts/agent-provider.md, including a model that never calls a tool
- [X] T055 [P] [US3] Run the shared connector tests for it with a scripted model in `tests/agents/vscode-model.test.ts`, adding refused permission and a model with a small limit
- [X] T056 [US3] Offer both kinds of agent in `src/extension/extension.ts` and `src/panel/start-screen.tsx`, remember the choice, update the size limit when it changes, and explain what to do when none is available (depends on T054)
- [X] T057 [US3] **Owner, needs a VS Code model**: complete check 10 in `specs/001-change-walkthrough/quickstart.md`, and record in `specs/001-change-walkthrough/research.md` how well the model followed the tools and how much quota it used

**Checkpoint**: Both kinds of agent work. This story is not done until it has been tried with a real model.

---

## Phase 6: User Story 4 - Use the original request as the reason (Priority: P3)

**Goal**: Find the developer's Claude Code prompts for uncommitted changes, and let them check the prompts first

**Independent Test**: Quickstart check 11: the right prompts are offered, edits are respected, and nothing is sent
before Start

### Implementation for User Story 4

- [X] T058 [US4] Implement the connector's `findPrompts` method (contracts/agent-provider.md) in `src/agents/claude-code/find-prompts.ts`, as in research.md R9, returning `data-model.md` `Background.prompts` grouped by conversation
- [X] T059 [P] [US4] Test it in `tests/agents/find-prompts.test.ts` with invented conversations: skill text, subagent reports, prompts before the last commit or a summary, shell commands, several conversations, and none found
- [X] T060 [US4] Show prompts for checking, editing, and removing in `src/panel/start-screen.tsx`, naming the agent that will receive them, and call `findPrompts` through the connector interface, only for uncommitted changes, in `src/extension/extension.ts` (depends on T058)
- [X] T061 [P] [US4] Test in `tests/panel/start-screen.test.tsx` that only the prompts that remain, as edited, are included in the `start` message
- [X] T062 [US4] **Owner**: complete check 11 in `specs/001-change-walkthrough/quickstart.md`

**Checkpoint**: Reasons can come from the developer's own prompts

---

## Phase 7: User Story 5 - Return to a walkthrough (Priority: P3)

**Goal**: Reopen a saved walkthrough, with progress, without contacting the agent

**Independent Test**: Quickstart check 12: content and progress survive a restart, and nothing is sent

### Implementation for User Story 5

- [X] T063 [US5] Implement saving, loading, listing, and deleting in `src/core/store/walkthrough-store.ts`, saving only complete walkthroughs, checking files on load, and applying `data-model.md` `Walkthrough.formatVersion`, `Walkthrough.state`, and `Walkthrough.progress`
- [X] T064 [P] [US5] Test the store in `tests/core/store/walkthrough-store.test.ts`: damaged files, a newer format version, an interrupted save, deletion, and no credentials in saved files
- [X] T065 [US5] Save on completion and on progress, and add the `openSaved` and `deleteAll` commands in `src/extension/saved-walkthroughs.ts` and `package.json` (depends on T063)
- [X] T066 [US5] Add Delete, the note about what saved files contain, and the out-of-date message with an option to create a new walkthrough in `src/panel/walkthrough-screen.tsx` (depends on T065)
- [X] T067 [P] [US5] Write tests that run inside VS Code in `tests/extension/saved-walkthroughs.test.ts`, checking that reopening never calls the agent and takes under 2 seconds. **Owner**: run them with `npm run test:vscode`, or ask for them to be run
- [X] T068 [US5] **Owner**: complete check 12 in `specs/001-change-walkthrough/quickstart.md`

**Checkpoint**: All five stories work

---

## Phase 8: Polish & Cross-Cutting Concerns

- [X] T069 [P] Write `README.md` for users: what the extension does, setup, what is sent and to whom, and known limits
- [X] T070 [P] Review security in `src/extension/panel-host.ts`, `src/core/git/`, and `src/agents/`: the content security policy, message checks, path checks, and error messages without code or credentials
- [X] T071 Package the extension from `package.json` and confirm that it is under 10 MB and leaves out the SDK's bundled Claude Code
- [X] T072 **Owner**: complete check 13 in `specs/001-change-walkthrough/quickstart.md`, for keyboard use and high contrast
- [ ] T073 **Owner**: measure SC-003, SC-004, and SC-006 as described in `specs/001-change-walkthrough/quickstart.md`, and record the results there. SC-005 was dropped as a release requirement and not formally measured. Started; the rest is needed before the Marketplace release, not for publishing the source
- [ ] T074 Record Anthropic's answer about the packaged extension (R11) in `specs/001-change-walkthrough/research.md`. Needed before a packaged release, not for publishing the source

After these tasks, run `/speckit-converge`, which includes the constitution's compliance review.

---

## Dependencies & Execution Order

```text
Setup → Foundational → trial review (T028) → US1 → US2
                                               ├──→ US3
                                               ├──→ US4
                                               └──→ US5
                                                     ↓
                                          Polish → /speckit-converge
```

- **US1** needs only the foundation.
- **US2 to US5** each need the panel from US1, but not each other. The recommended order is by priority.
- **Shared files**: several stories change `package.json`, `src/extension/extension.ts`, and the panel screens,
  so work on one story at a time unless the changes are coordinated.
- Within a phase, tasks run in number order unless marked [P] or a dependency says otherwise. Tests can be
  written before or after the code they check, but both must be finished before the checkpoint.

## Parallel Opportunities

| Phase | Can be done together |
|---|---|
| Setup | T002 and T003; then T005 to T008 |
| Foundational | T010 and T011; tests T014, T016, T021, T024, and T026 alongside later code |
| US1 | T030 and T031; then T032, T033, T036, and T037; then T040, T043, and T045 |
| US2 | T048 with T047; then T049 |
| US3 | T055 with T056 |
| US4 | T059 with T060; then T061 |
| US5 | T064 with T065; then T067 |
| Polish | T069 and T070 |

## Implementation Strategy

1. **Prove it first**: finish phases 1 and 2, run the trial, and decide whether the design or targets change.
2. **MVP**: finish User Story 1, then use it on real changes before adding anything.
3. **Add one story at a time** in priority order, stopping at each checkpoint for the owner's test.
4. **Commit** at checkpoints or after a logical group of tasks, asking the owner before each commit and push.

## Phase 9: Convergence

- [X] T075 CRITICAL: In an incomplete walkthrough, list the changes of steps that were not finished, and all included changes if there is no outline, as not covered in `src/core/walkthrough/session.ts`. In `src/panel/walkthrough-screen.tsx`, only say "Every change is explained by a step" when the walkthrough is complete. Add tests for both. Per Constitution I, FR-012 (contradicts)
- [X] T076 Check whether sign-in still works when it is set up in Claude Code's own settings, such as `apiKeyHelper` or a cloud provider, because `src/agents/claude-code/connector.ts` does not load settings. Support it, or list it under "Known limits" in `README.md`, and record the result under R2 in `specs/001-change-walkthrough/research.md`. Per FR-007, plan: R2 "To confirm" (partial)
- [X] T077 Run the automated tests on macOS and Linux, and fix what fails, or change the target platforms in `specs/001-change-walkthrough/plan.md`. Per plan: Target Platform (partial)
- [X] T078 **Owner**: go through one saved walkthrough with a screen reader, such as Windows Narrator, and record the result in `specs/001-change-walkthrough/quickstart.md`. Per FR-023 (partial)
