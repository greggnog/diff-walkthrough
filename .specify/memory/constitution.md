# Diff Walkthrough Constitution

## Core Principles

### I. Grounded in the Diff

- Every walkthrough step MUST reference the specific files and changed lines it explains.
- References MUST be checked in code against the actual diff before display. A step whose
  references do not match MUST NOT be shown as valid.
- Every change in the selected input MUST be either covered by a step or listed as not covered.
- Stated reasons for a change MUST be labeled as inferred unless they come from a source such as a
  commit message, code comment, or spec, in which case the source MUST be identified.

Rationale: reviewers rely on the walkthrough to understand code they did not write. A confident
but wrong explanation, or a silently skipped change, is worse than no explanation.

### II. The Reviewer Stays in Control

- The extension MUST NOT modify source files, the git index, branches, or commits.
- Reviewers MUST be able to move through steps in any order and reach the underlying code from
  every step.
- The walkthrough MUST NOT approve a change or declare it safe. It explains, and it points out
  what to double-check.
- Reviewers MAY use the extension to post their own comments and review decisions. The extension MUST
  show exactly what will be posted and where, and MUST post only after the reviewer confirms. It MUST
  NOT suggest a decision, and agents MUST NOT be able to post.

Rationale: the product supports human review; it does not replace it.

### III. Portable Core

- Diff collection, step ordering, validation, and the walkthrough format MUST live in a core that
  does not import any editor API.
- Editor-specific code MUST be limited to presentation and editor integration.
- All agent access MUST go through one interface owned by the core. Agent-specific code MUST NOT
  appear outside that interface's implementations.
- v1 MUST NOT include speculative support for additional editors or agents.

Rationale: other editors are planned and agent APIs change quickly. Clear boundaries keep both
replaceable without building for them early.

### IV. Private and Transparent

- Code MUST be sent only to the agent the user has selected, and only after the user starts a
  walkthrough. The only exception is code quoted in a review that the user posts to the service that
  hosts the change.
- The extension MUST contact a code hosting service only for a change the user chose to review, and
  MUST sign in through the editor.
- The extension MUST NOT collect telemetry.
- The user MUST be able to see which agent will be used and what set of changes will be sent.
- When a diff exceeds the configured size limit, the extension MUST tell the user before sending
  it. It MUST NOT truncate content silently.
- Credentials MUST NOT be written to logs, caches, or walkthrough files.

Rationale: the input is often private source code, and agent usage can cost money.

### V. Tested Without a Live Model

- Core logic MUST have automated tests. Writing them before the implementation is suggested where it
  helps, but is not required.
- Automated tests MUST NOT call a live model. They MUST use recorded or hand-written responses.
- Agent output MUST be treated as untrusted input. Tests MUST cover malformed, incomplete, and
  incorrect responses.
- Every bug fix in core logic MUST include a test that reproduces the bug.

Rationale: model output varies between runs, so everything around it has to be predictable.

### VI. Simple, Root-Cause Engineering

- Each dependency and abstraction MUST serve a requirement in the current spec. The plan MUST
  record any exception and the simpler alternative that was rejected.
- Fixes MUST address the identified root cause. Suppressed errors, arbitrary delays, and
  special-case patches that hide a problem are not acceptable fixes.
- After 3-4 failed attempts at the same problem, work MUST pause for online research before
  another attempt.

Rationale: a tool that explains complexity to reviewers has to keep its own complexity justified.

## Technical and Privacy Constraints

- VS Code is the only target editor for v1.
- Webviews, if used, MUST use a restrictive content security policy and MUST escape diff content
  and agent output.
- Git commands MUST be run without passing user-controlled values through a shell.
- Agent and git failures MUST produce a message that states what failed and what the user can do.
- Plans MUST prefer options that work for the widest range of users and that avoid unresolved legal or
  licensing questions. This covers dependencies, agents, services, and distribution. When a plan
  cannot avoid such a question, it MUST record the question and a fallback.
- Choices about presentation, agent integration, supported inputs, step ordering, and the
  explanation format belong in the spec and plan, not in this constitution.

## Development Workflow

- Features MUST follow the core Spec Kit order: specify → plan → tasks → implement → converge. The
  project owner MUST approve the output of each phase before the next begins.
- These Spec Kit commands are optional. When used, they run at these points:
  - `/speckit-clarify`: after specify, before plan;
  - `/speckit-checklist`: after plan;
  - `/speckit-analyze`: after tasks, before implement.
- Planning MUST NOT start while the spec contains unresolved clarification markers, whether they are
  resolved through `/speckit-clarify` or by editing the spec directly.
- When converge adds tasks, implement and converge MUST be repeated until no required work remains.
- When implementation shows that a spec or plan is wrong, that document MUST be updated before the
  code departs from it.
- AI agents working on this project MUST:
  - ask the project owner before every git commit and push;
  - leave UI testing to the project owner, and launch dev servers or the extension host only when
    asked;
  - give the project owner install commands for tools instead of running them;
  - not use git worktrees.
- Every change to the main branch MUST go through a pull request with passing tests. Each feature spec
  gets its own branch. A change outside a feature, such as a small fix, also gets its own branch.

## Governance

- This constitution takes precedence over other project practices. When a spec, plan, or task
  conflicts with it, either that document changes or the constitution is amended first.
- Amendments are made through `/speckit-constitution`, MUST state their reason, and require the
  project owner's approval.
- Versions follow semantic versioning: MAJOR for removing or redefining a principle, MINOR for
  adding a principle or materially expanding guidance, PATCH for clarifications.
- Every plan MUST complete its Constitution Check before research and again after design. Any
  violation MUST be justified in the plan's Complexity Tracking table.
- Compliance MUST be reviewed as part of converge, before a feature is considered complete.

**Version**: 1.2.0 | **Ratified**: December 2026 | **Last Amended**: December 2026
