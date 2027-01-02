# Feature Specification: Change Walkthrough

**Feature Branch**: None. Work happens on `main` for now, as the constitution allows.

**Created**: December 2026

**Status**: Approved (December 2026)

**Input**: User description: "A VS Code extension (other editors later) for reviewing AI-generated code. It takes a branch, a commit, or uncommitted local changes and uses the current AI agent to give a visual, step-by-step walkthrough of the changes in a logical order. Each step explains: the old behavior (if any), the new behavior, and the decisions made about complexity, architecture, etc."

## Clarifications

### Session 1 (December 2026)

- Q: What form should "visual" take in v1? → A: A walkthrough panel. (The original answer
  also had the editor move with each step; the answer about in-panel diffs replaced that part.)
- Q: What happens when a change is too large? → A: Ask the developer to narrow it. The limit should be
  high enough that developers rarely reach it.
- Q: Which agents does v1 support? → A: Both the developer's own Claude Code and the AI models
  available inside VS Code, such as Copilot's. Claude Code is built first because the project owner can
  test with it from the start.
- Q: Should each step show its own diff inside the walkthrough panel, with the editor opening only on
  request? → A: Yes. Each step shows a compact diff of only its own lines in a single column, with a
  switch to see just the resulting code.
- Q: Where should the walkthrough look for the reasons behind a change? → A: For all changes: commit
  messages, code comments, documents in the repository, and an optional background note. For
  uncommitted changes made with Claude Code: also the developer's own prompts, found automatically and
  checked by the developer before sending. The conversation is evidence for the reasons; a fresh agent
  writes the walkthrough.
- Q: How much unchanged code may the agent see? → A: The full changed files and related code elsewhere in
  the repository. Files ignored by Git and anything outside the repository are off limits.
- Q: Can the developer start reading before the walkthrough is finished? → A: Yes. The overview and the
  ordered step titles appear first, then each step fills in once its code references are checked.
- Q: How much explanation does each step show at first? → A: Short text for before, now, and why, plus
  anything to double-check. Notes on complexity and architecture are collapsed until opened.

### Session 2 (December 2026)

- Q: What happens if files are edited while a walkthrough is being created? → A: Affected steps are
  marked as out of date.
- Q: How are submodules and unresolved merge conflicts handled? → A: Submodules are listed as not
  covered. Conflicts must be resolved before a walkthrough can start.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Understand uncommitted changes step by step (Priority: P1)

A developer has asked an AI agent to change their code. Before committing, they start a walkthrough
of the uncommitted changes. They get an ordered series of steps, each showing the code it refers to
and explaining how it behaved before, how it behaves now, and why it was probably done that way.

**Why this priority**: This is the core value of the product, at the moment when finding a problem is
cheapest. On its own it is a usable product.

**Independent Test**: Make a known set of uncommitted changes in a sample repository, start a
walkthrough, and confirm that every change is explained by a step or listed as not covered.

**Acceptance Scenarios**:

1. **Given** a repository with uncommitted changes, **When** the developer starts a walkthrough of
   them, **Then** they see an overview of the change and an ordered list of steps.
2. **Given** an open walkthrough, **When** the developer selects any step, **Then** they see its
   explanation and a diff of the exact changed lines it refers to, together in the panel.
3. **Given** a step that changes existing behavior, **When** it is displayed, **Then** it describes
   both the old and the new behavior.
4. **Given** a step that only adds new code, **When** it is displayed, **Then** it says that there was
   no previous behavior.
5. **Given** a reason that is not stated in any source, **When** it is displayed, **Then** it is
   labeled as inferred.
6. **Given** a step whose diff is hard to read, **When** the developer switches to the result, **Then**
   they see only the resulting code, without the removed lines.
7. **Given** changes that no step explains, **When** the walkthrough is complete, **Then** those
   changes are listed as not covered.
8. **Given** a walkthrough that is still being created, **When** its first steps are ready, **Then** the
   developer can read them, and can see how many steps are planned.

---

### User Story 2 - Review a branch or a commit (Priority: P2)

A developer wants to understand work that is already committed: a whole branch compared with the
branch it will merge into, or one commit. They choose what to review and get the same kind of
walkthrough.

**Why this priority**: It extends the same value to reviewing finished work and other people's work,
but depends on the walkthrough from User Story 1.

**Independent Test**: In a sample repository with a known branch and commit, start a walkthrough of
each and confirm that it covers exactly the expected changes.

**Acceptance Scenarios**:

1. **Given** a branch with commits that are not in its base branch, **When** the developer reviews it,
   **Then** the walkthrough covers only the changes made since the branch diverged from its base.
2. **Given** a suggested base branch, **When** the developer picks a different one, **Then** the
   walkthrough uses their choice.
3. **Given** a commit in the repository's history, **When** the developer reviews it, **Then** the
   walkthrough covers only that commit's changes.
4. **Given** commit messages for the selected changes, **When** a step uses one as the reason for a
   decision, **Then** the step identifies that commit as the source.

---

### User Story 3 - Use an AI model available in VS Code (Priority: P2)

A developer who does not use Claude Code, but has access to an AI model through VS Code, such as
Copilot's, selects that model and gets the same kind of walkthrough.

**Why this priority**: Many potential users have only this kind of access, so wide adoption depends on
it. It comes after the core experience has been proven with Claude Code.

**Independent Test**: With Claude Code unavailable and a VS Code model available, create a walkthrough
of a known change and confirm that it meets the same coverage and reference rules.

**Acceptance Scenarios**:

1. **Given** only a VS Code model is available, **When** the developer starts a walkthrough, **Then**
   it is created with that model and has the same structure as one created with Claude Code.
2. **Given** both kinds of agent are available, **When** the developer starts a walkthrough, **Then**
   they can choose which one to use, and their choice is remembered.
3. **Given** VS Code asks for permission to use a model, **When** the developer refuses, **Then**
   nothing is sent and they are told how to continue.

---

### User Story 4 - Use the original request as the reason (Priority: P3)

A developer has just used Claude Code to make changes that are not committed yet. When they start a
walkthrough, the prompts that led to those changes are found and filled in for them. They check, edit,
or remove the prompts, and the walkthrough uses them to explain why the code changed.

**Why this priority**: It replaces guessed reasons with real ones and saves pasting. The walkthrough is
already useful without it, because a background note can be typed or pasted from the start.

**Independent Test**: Make changes in a sample repository with Claude Code, start a walkthrough, and
confirm that the right prompts are offered, that edits to them are respected, and that nothing is sent
before the developer continues.

**Acceptance Scenarios**:

1. **Given** uncommitted changes made in a recent Claude Code conversation, **When** the developer
   starts a walkthrough, **Then** the related prompts are shown for checking before anything is sent.
2. **Given** prompts that were found, **When** the developer edits or removes some, **Then** only what
   remains is sent.
3. **Given** a step whose reason comes from a prompt, **When** it is displayed, **Then** the prompt is
   identified as the source.
4. **Given** no related conversation can be found, **When** the developer starts a walkthrough, **Then**
   it continues normally, with the optional background note.
5. **Given** a branch or commit is being reviewed, **When** the developer starts a walkthrough, **Then**
   no prompts are searched for or requested.

---

### User Story 5 - Return to a walkthrough (Priority: P3)

A developer is interrupted partway through a review. They reopen the walkthrough later and continue
where they stopped, without waiting for it or paying for it again.

**Why this priority**: It saves time and cost, but a walkthrough is still useful without it.

**Independent Test**: Create a walkthrough, visit some steps, restart the editor, and reopen it.
Confirm that the content and visited steps are intact and that nothing was sent to the agent.

**Acceptance Scenarios**:

1. **Given** a completed walkthrough whose changes are the same, **When** the developer reopens it,
   **Then** it appears with their progress and without contacting the agent.
2. **Given** a completed walkthrough whose underlying changes are now different, **When** the
   developer reopens it, **Then** they are told that it is out of date and can create a new one.
3. **Given** a saved walkthrough, **When** the developer deletes it, **Then** its content is removed
   from their machine.

---

### Edge Cases

- **Nothing to review**: the selection contains no changes. The developer is told so, and nothing is
  sent to the agent.
- **No repository**: the open folder is not under version control, or contains several repositories.
  The developer gets an explanation, or is asked which repository to use.
- **Untracked files**: files not yet tracked by version control count as uncommitted changes, unless the
  repository ignores them.
- **Content that cannot be explained as text**: binary files are listed as not covered. Renames with
  no content change are described as renames.
- **New files**: a step shows added files as plain code, not as a diff in which every line is added.
- **Deleted code**: a step that only removes code shows the removed lines, and has no resulting code to
  switch to.
- **Code that is not checked out**: steps for other branches or older commits show their diffs normally.
  Opening them in the editor shows the comparison only.
- **Several possible conversations**: when more than one recent conversation edited the changed files, the
  prompts are grouped by conversation so the developer can keep only the relevant ones.
- **Generated files and lock files**: these are listed as not covered by default, with the reason.
- **Merge commits**: the commit is compared with its first parent, and the developer is told so.
- **Secrets in tracked files**: a file that Git tracks is not off limits, even if it contains secrets. The
  developer can exclude it before anything is sent.
- **Agent unavailable**: no agent is available, access is refused, or a usage limit is reached. The
  developer is told what happened and what to do next.
- **Unusable agent response**: the response is incomplete or refers to code that is not in the
  changes. Invalid steps are not shown as valid, and the affected changes are listed as not covered.
- **Change too large**: the change exceeds what the selected agent can accept. The developer is told the
  size and the limit, and is asked to narrow the selection. Nothing is sent until they do.
- **Cancellation**: the developer cancels while the walkthrough is being created. No more content is
  sent. Finished steps stay readable, and the walkthrough is marked incomplete.
- **A step that cannot be completed**: its title stays in place with a message saying that it could not be
  explained, and its changes are listed as not covered.
- **Code changes during creation or review**: affected steps are marked as out of date. A walkthrough that
  is still being created continues to describe the changes as they were when it started.
- **Submodules**: a changed submodule is listed as not covered, with the reason.
- **Unresolved merge conflicts**: the developer is told which files have conflicts and asked to resolve
  them first. Nothing is sent. This applies only to uncommitted changes.
- **Instructions hidden in the code**: text in the changes that tries to direct the agent does not
  cause any action beyond producing the explanation.

## Requirements *(mandatory)*

### Functional Requirements

**Choosing what to review**

- **FR-001**: Developers MUST be able to start a walkthrough of all uncommitted changes, including
  staged, unstaged, and new files.
- **FR-002**: Developers MUST be able to start a walkthrough of a branch compared with a base branch.
  The system MUST suggest a base and let the developer change it.
- **FR-003**: Developers MUST be able to start a walkthrough of a single commit.
- **FR-004**: Developers MUST be able to add an optional background note when starting any walkthrough,
  such as a pull request description, a ticket, or the prompt given to an AI tool.
- **FR-005**: For uncommitted changes only, the system MUST look for recent Claude Code conversations on
  the developer's machine that edited the changed files, and offer the developer's prompts from them.
  It MUST show those prompts, and which agent will receive them, and let the developer edit or remove
  them before anything is sent.
- **FR-006**: Before sending anything, the system MUST show the agent to be used, the files to be
  included, the size of the change, and that the agent can look up related unchanged code in the
  repository. Developers MUST be able to exclude files or cancel.

**Creating the walkthrough**

- **FR-007**: Developers MUST be able to create walkthroughs with either their own installed Claude Code
  or an AI model available inside VS Code. When both are available, they MUST be able to choose, and the
  system MUST remember the choice. Walkthroughs from either MUST have the same structure and pass the
  same checks.
- **FR-008**: Steps MUST be ordered so that code appears before the code that depends on it, where
  such a relationship exists, and tests appear with or directly after the behavior they check.
- **FR-009**: The walkthrough MUST begin with an overview of the purpose of the change and the reason
  for the order of the steps.
- **FR-010**: Related changes in different files MUST be able to share one step, and unrelated changes
  in one file MUST be able to appear in different steps.
- **FR-011**: The system MUST check every step's code references against the actual changes before
  displaying the step.
- **FR-012**: The system MUST list every change that no step covers, with the reason if known.
- **FR-013**: When a change exceeds the size limit, the system MUST tell the developer before sending
  it and ask them to narrow it by excluding files or choosing a smaller selection. Files excluded by
  default, such as generated files, MUST NOT count toward the limit. The limit MUST be at least 5,000
  changed lines whenever the selected agent can accept that much.
- **FR-014**: While creating a walkthrough, the system MUST show the overview and the ordered step titles
  first, then fill in each step once it passes the check in FR-011. The order of steps MUST NOT change
  after the titles appear. The system MUST show progress, mark the walkthrough as unfinished until it is
  complete, and allow cancellation.

**Explaining each step**

- **FR-015**: Every step MUST include a title, the changed lines it covers, the old behavior (or a
  statement that there was none), the new behavior, and the reason for the change.
- **FR-016**: A step MUST describe complexity, architecture decisions, and things to double-check when
  there is something relevant to say, and MUST omit those parts when there is not.
- **FR-017**: Each step MUST show the old behavior, new behavior, and reason in no more than two sentences
  each, and MUST show any things to double-check without an extra click. Complexity and architecture notes MUST be collapsed
  at first. Opening them MUST NOT contact the agent.
- **FR-018**: Reasons MUST be labeled as inferred or identify their source. Sources are commit messages,
  code comments, documents in the repository, the background note, and prompts found under FR-005.
- **FR-019**: The walkthrough MUST NOT state or imply that a change is approved or safe.

**Following the walkthrough**

- **FR-020**: The system MUST present the overview, steps, and uncovered changes in a walkthrough panel.
  Each step MUST show its explanation together with a single-column diff of only the lines it covers,
  grouped by file, with line numbers and a few unchanged lines around them. Developers MUST be able to
  show more surrounding lines, and to switch between the diff and the resulting code alone.
- **FR-021**: Developers MUST be able to move to the next or previous step, jump to any step, and see
  which steps they have visited.
- **FR-022**: Developers MUST be able to open the underlying code in the editor from every step, as a
  full before-and-after comparison or, when it exists in the working folder, as the file itself. The
  editor MUST NOT open or move unless the developer asks.
- **FR-023**: Developers MUST be able to use every walkthrough function with only a keyboard, and
  content MUST be available to screen readers.

**Saving and privacy**

- **FR-024**: The system MUST save completed walkthroughs and progress on the developer's machine
  only, and MUST let developers delete them.
- **FR-025**: Reopening a walkthrough whose changes are the same MUST NOT contact the agent.
- **FR-026**: The system MUST tell developers when a walkthrough no longer matches the code, including
  when files change while it is being created.
- **FR-027**: The system MUST NOT modify source files, staged changes, branches, or commits, and MUST
  prevent the agent from doing so while it creates a walkthrough.
- **FR-028**: The system MUST send code only to the selected agent, only after the developer starts a
  walkthrough, and MUST NOT collect telemetry.
- **FR-029**: The agent MUST be able to use the full content of changed files and related unchanged code
  from the same repository. The system MUST prevent it from reading files that Git ignores, files the
  developer excluded, and anything outside the repository. Prompts included under FR-005 are the only
  exception.
- **FR-030**: When something fails, the system MUST say what failed and what the developer can do.

### Key Entities

- **Change Set**: the changes selected for review. It has a source (uncommitted changes, a branch and
  its base, or a commit) and contains changed files and lines.
- **Background**: optional information about why the change was made. It contains the developer's note and
  any prompts they chose to include.
- **Walkthrough**: the explanation of one change set. It has the background used, an overview,
  ordered steps, a list of changes not covered, the agent used, and the time it was created.
- **Step**: one part of a walkthrough. It has a title, code references, old behavior, new behavior,
  reason, and optional notes on complexity, architecture, and things to double-check.
- **Code Reference**: a link from a step to specific changed lines in the change set.
- **Review Progress**: which steps the developer has visited and where they stopped.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In every completed walkthrough, 100% of the selected changes are either explained by a step or
  listed as not covered.
- **SC-002**: 100% of displayed code references point to lines that are part of the selected changes.
- **SC-003**: Developers can start a walkthrough of uncommitted changes within 30 seconds of deciding
  to, without reading documentation, once an agent is available.
- **SC-004**: For a change of up to 500 changed lines, in at least 90% of attempts, the overview and step
  titles appear within 45 seconds and the walkthrough is complete within 2 minutes.
- **SC-005**: On a sample set of 10 real changes, a reviewer who knows the code judges at least 90% of
  the old and new behavior descriptions to be accurate. (Not formally measured, and not required for a
  release.)
- **SC-006**: At least 4 out of 5 trial users can correctly describe the purpose and main risk of an
  unfamiliar change after following its walkthrough.
- **SC-007**: Reopening a saved walkthrough takes under 2 seconds and has no agent cost.
- **SC-008**: Creating and following a walkthrough leaves the repository's files, staged changes,
  branches, and commits exactly as they were.

## Assumptions

- Users are developers who review code on their own machine in VS Code, and already have access to an
  AI agent. The extension does not supply or pay for one.
- Projects use Git.
- The extension is aimed at AI-generated changes but works the same for code written by people. It
  does not try to detect who wrote the code.
- When there is no commit message, note, or prompt that explains a change, most reasons will be inferred.
- Claude Code keeps conversations for a limited time (30 days by default), so older prompts may not be
  found.
- Agents may not report prices, so the size of the change stands in for a cost estimate.
- Explanations are in English for v1.
- The project will be open sourced once it is in a good state.
- Before a packaged release, it must be confirmed that a published extension may run a user's signed-in
  Claude Code. If it may not, an Anthropic API key supplied by the user is the fallback.

**Out of scope for v1**

- Editors other than VS Code
- Arbitrary commit ranges; comparing a branch with a base covers the main need
- Fetching pull requests or posting review comments
- Sharing walkthroughs with other people
- Editing or fixing code from the walkthrough
- Follow-up questions to the agent about a step
- Finding prompts automatically from tools other than Claude Code
- Letting developers choose between different ordering methods
