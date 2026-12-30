# Tasks: GitHub Pull Request Review

**Input**: [Design documents](./)

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: Included, because the constitution (principle V) requires automated tests for core logic. Writing them
before the code is suggested, not required. No automated test may call a live model or contact GitHub.

**Organization**: Tasks are grouped by user story, so each story can be built and tested on its own.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can be done in parallel with neighboring [P] tasks (different files, no unfinished dependencies)
- **[Story]**: the user story the task belongs to (US1 to US3)
- **Owner**: a step for the project owner, because it uses their accounts, posts to GitHub, or tests the UI
- Paths are relative to the repository root. `data-model.md` and `contracts/` are in this folder. "001" is
  `specs/001-change-walkthrough/`.

---

## Phase 1: Setup

**Purpose**: A place for GitHub code that cannot depend on the editor

- [X] T001 Create `src/github/tsconfig.json` without VS Code or DOM types, like `src/core/tsconfig.json`. Add it to `typecheck` in `package.json`, include `tests/github/**/*.test.ts` in `vitest.config.ts`, and extend `eslint.config.mjs` so that `src/github` cannot import `vscode`, agents, the extension, or the panel, and `src/core` cannot import `src/github`

**Checkpoint**: All checks pass, and importing `vscode` in `src/github` fails `npm run typecheck`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Read a pull request from the command line. There is no UI yet.

- [X] T002 Extend the schemas in `src/core/walkthrough/model.ts` with the pull request kind of `data-model.md` `ChangeSet.source` and with `ChangeSet.pullRequest`, `PullRequest.id`, `PullRequest.url`, `PullRequest.title`, `PullRequest.description`, `PullRequest.author`, `PullRequest.state`, `PullRequest.baseBranch`, `PullRequest.headBranch`, `PullRequest.totals`, `PullRequest.missingCommitMessages`, `Background.useTitle`, `Background.useDescription`, and the pull request kind of `ReasonSource.kind` and `ReasonSource.location`. Walkthroughs saved before this change must still load
- [X] T003 [P] Implement link reading in `src/github/pull-request-link.ts` as described under "Links" in contracts/github.md, with tests in `tests/github/pull-request-link.test.ts` for links to parts of a pull request, other hosts, look-alike hosts, user names in links, issues, and plain text
- [X] T004 [P] Extend `src/core/git/run-git.ts` with environment variables for one call, and remove Git's tracing variables from every call (research.md R4). Test in `tests/core/git/run-git.test.ts` that a secret passed this way is not in the arguments, output, or errors
- [X] T005 Implement the GitHub client in `src/github/client.ts` for calls 1, 2, and 3 in contracts/github.md: the token comes from a function, answers are checked with Zod, reading is repeated once after a connection failure, redirects to other hosts are refused, and each cause under "Failures" gives its own message (depends on T002)
- [X] T006 [P] Create a scripted GitHub in `tests/github/scripted-github.ts`, and test the client in `tests/github/client.test.ts`: malformed answers, missing access, single sign-on, limits, a rejected token, lost connections, more than 250 commits, and a deleted author
- [X] T007 Implement the download in `src/github/download.ts`: an empty bare repository in a given folder, a fetch of exactly two commits with the settings in research.md R4, cancellation, deletion, removal of leftovers older than a day, and separate messages for an old Git version and for Git being unable to connect (depends on T004)
- [X] T008 [P] Test the download in `tests/github/download.test.ts` against a local repository, with the address passed in by the test: only two commits arrive, nothing is checked out, leftovers are removed, folders that it did not create are left alone, and cancelling leaves nothing behind
- [X] T009 Implement reading a pull request in `src/core/git/change-set.ts` by reusing the code for commits, and combine it with the client and download in `src/github/read-pull-request.ts`, including the comparison with `data-model.md` `PullRequest.totals` (depends on T005, T007)
- [X] T010 [P] Test reading a pull request in `tests/github/read-pull-request.test.ts`: changes since the merge base only, a fork, a merged pull request, different totals, and invalid commit IDs being refused before they reach Git. Also test that the agent's tools can read and search unchanged code from the downloaded version, within the limits of 001 FR-029 (FR-008)
- [X] T011 Create `scripts/read-pull-request.ts`, which reads public pull requests without signing in and compares totals with GitHub. Run it on 10 pull requests of different kinds, including a deleted fork if one can be found, and record the results and times in research.md R2, against the 10-second goal in plan.md

**Checkpoint**: Real public pull requests are read correctly from the command line

---

## Phase 3: User Story 1 - Get a walkthrough from a pull request link (Priority: P1) 🎯 MVP

**Goal**: Paste a link and get a walkthrough that also shows the comments already made

**Independent Test**: Paste the link of a known pull request, start the walkthrough, and confirm that it covers exactly
the changes GitHub shows

- [X] T012 [US1] Implement sign-in in `src/extension/github-sign-in.ts` with VS Code's GitHub authentication, asked for only after a link is accepted, continuing with the same link afterwards, and signing in again when the token is rejected (FR-002)
- [X] T013 [US1] Add the `diffWalkthrough.reviewPullRequest` command in `package.json` and `src/extension/extension.ts`, working without an open folder, with the link prompt and clipboard rule in contracts/extension-surface.md, progress with cancel, and the download deleted when the panel closes (FR-001, FR-004, FR-005; depends on T009, T012)
- [X] T014 [P] [US1] Give the title and description to the agent as material that is information only, in `src/core/agent/instructions.ts`, and check quotes from them in `src/core/walkthrough/check-step.ts`, respecting `data-model.md` `Background.useTitle` and `Background.useDescription` (FR-007). Test both, including an empty description and one that tries to direct the agent
- [X] T015 [US1] Describe pull requests in `src/extension/describe-source.ts` and show the details on the start screen in `src/panel/start-screen.tsx`, `src/extension/messages.ts`, and `src/extension/review-controller.ts`: title, author, state, branches, version, different totals, missing commit messages, and the choices to leave out the title or description (FR-003, FR-006), with tests in `tests/panel/start-screen.test.tsx`
- [X] T016 [US1] Save pull request walkthroughs in global storage and list them in every window, in `src/core/store/walkthrough-store.ts`, `src/extension/saved-walkthroughs.ts`, and `src/extension/extension.ts`, with the additions under "Saved file changes" in data-model.md. Test that a reopened walkthrough can show everything, including the full comparison, without the download
- [X] T017 [US1] Check for new commits when a pull request walkthrough is reopened, in `src/extension/review-controller.ts`, and when Start is selected, and show the result and a way to use the newer version (FR-010). Being offline must not prevent reading
- [X] T018 [P] [US1] Load existing comments in `src/github/client.ts` (call 5), up to the limit in contracts/github.md, as `data-model.md` `ExistingThread.location`, `ExistingThread.path`, `ExistingThread.isResolved`, `ExistingThread.isOutdated`, and `ExistingThread.comments`, with tests in `tests/github/client.test.ts`
- [X] T019 [US1] Show existing comments under their lines as plain text in `src/panel/diff-view.tsx` and a new `src/panel/comments.tsx`, list the others separately, and say when they could not be loaded (FR-014). Test in `tests/panel/comments.test.tsx`, including hidden characters and HTML in comments (depends on T018)
- [X] T020 [P] [US1] Test the whole flow with a scripted agent and scripted GitHub in `tests/review/pull-request-review.test.ts`: nothing is sent before Start, the agent never receives comments or the token, no log contains private data, and the open repository is unchanged (FR-009, FR-022, SC-006)
- [X] T021 [US1] Add pull requests to `README.md` (what the `repo` permission allows and why it is needed, employers' rules, and not being affiliated with GitHub) and to `docs/manual-testing.md`
- [X] T022 [US1] **Owner**: do checks 1 to 4 and 11 in quickstart.md, including a private pull request you're allowed to use, if you have one
- [X] T045 [US1] Added after T022: end a request to GitHub at its time limit or on Cancel even if VS Code never sends it, in `src/github/client.ts`, and say what to do when the panel stays blank, in `src/extension/load-check.ts`, `src/extension/panel-host.ts`, and `README.md`. Test both, and correct `docs/manual-testing.md`

**Checkpoint**: Walkthroughs from links are usable on their own

---

## Phase 4: Posting trial

**Purpose**: Confirm how GitHub behaves before drafts and submitting depend on it

- [X] T023 **Owner**: approve and create the private test repository described in quickstart.md. The commands are provided, and nothing is created without approval
- [X] T024 Try the five points in research.md R11 with a script outside the repository. It uses the owner's `gh` sign-in without showing or saving the token, and refuses any repository but that one. Clean up afterwards if the owner wants that, record the results there, and update contracts/github.md and data-model.md if something differs (depends on T023)

**Checkpoint**: No open questions about GitHub's behavior remain

---

## Phase 5: User Story 2 - Draft comments while reading (Priority: P2)

**Goal**: Write comments beside the code, and post them together

**Independent Test**: Draft comments on several lines, restart the editor, and confirm that they are intact and not on
GitHub. Then post them, and confirm that each one is on the right line

- [X] T025 [US2] Define drafts and submissions in `src/core/pull-request-review/model.ts`, applying `data-model.md` `CommentLocation.path`, `CommentLocation.side`, `CommentLocation.startLine`, `CommentLocation.line`, `DraftComment.id`, `DraftComment.owner`, `DraftComment.repo`, `DraftComment.number`, `DraftComment.head`, `DraftComment.location`, `DraftComment.lineText`, `DraftComment.body`, `DraftComment.updatedAt`, `DraftComment.placement`, `ReviewSubmission.owner`, `ReviewSubmission.repo`, `ReviewSubmission.number`, `ReviewSubmission.head`, `ReviewSubmission.account`, `ReviewSubmission.decision`, `ReviewSubmission.body`, `ReviewSubmission.drafts`, `ReviewSubmission.earlierReviews`, and `ReviewSubmission.startedAt`
- [X] T026 [P] [US2] Implement which lines accept comments in `src/core/pull-request-review/locations.ts` (research.md R7), and moving drafts to a new version in `src/core/pull-request-review/move-drafts.ts` (R9), with tests in `tests/core/pull-request-review/`: removed lines, renamed files, repeated text, and ranges across two sections
- [X] T027 [P] [US2] Implement the draft store in `src/core/store/draft-store.ts`: one file per draft, damaged files reported and kept, and names from GitHub never used as file names. Test it in `tests/core/store/draft-store.test.ts`, including two windows at once (FR-012)
- [X] T028 [US2] Add drafts to `src/extension/review-controller.ts` and `src/extension/messages.ts`: save, delete, move to a new version, and refuse locations that GitHub does not accept (FR-011; depends on T025, T026, T027)
- [X] T029 [US2] Add line selection and the comment editor by mouse and keyboard in `src/panel/diff-view.tsx` and `src/panel/comments.tsx`, marking drafts as not posted, and warning before unsaved text is lost, with tests in `tests/panel/comments.test.tsx`
- [X] T030 [P] [US2] Open uncovered changes with their lines in `src/panel/walkthrough-screen.tsx` and `src/extension/uncovered.ts`, so that they can be commented on (FR-011)
- [X] T031 [US2] Add **Comment on this** to "Double-check" points in `src/panel/walkthrough-screen.tsx`. It fills in the editor and saves nothing by itself (FR-013), with a test (depends on T029)
- [X] T032 [US2] Implement calls 6 and 7 in `src/github/client.ts`, the submission steps in `src/github/submit-review.ts`, and the record in `src/core/store/submission-store.ts`: the record saved before sending, one request, no automatic repeat, and the check after an unclear result (research.md R6; FR-019, FR-020; depends on T024, T025)
- [X] T033 [P] [US2] Test submitting in `tests/github/submit-review.test.ts`: refused, unclear and posted, unclear and not posted, unable to check, closing VS Code while sending, a second window, and that no other changing request can be sent (SC-004)
- [X] T034 [US2] Build the submit view in `src/panel/submit-screen.tsx` and `src/extension/submit-flow.ts` with only the comment decision: everything listed in contracts/extension-surface.md, newer commits, a pending review in the browser, and the posted result with its link (FR-015, FR-016, FR-018, FR-021), with tests in `tests/panel/submit-screen.test.tsx` (depends on T028, T032)
- [X] T035 [US2] Warn about drafts before walkthroughs are deleted, in `src/extension/saved-walkthroughs.ts`, and delete them with the last walkthrough of their pull request. List pull requests that have only drafts, so that they can be continued or deleted (FR-012)
- [X] T036 [US2] **Owner**: do checks 5 to 7 in quickstart.md

**Checkpoint**: Comments can be drafted and posted without leaving VS Code

---

## Phase 6: User Story 3 - Submit a review (Priority: P3)

**Goal**: Approve or request changes from the extension

**Independent Test**: Submit one review of each kind to test pull requests, and confirm them on GitHub

- [X] T037 [US3] Implement which decisions are allowed, and why others are not, in `src/core/pull-request-review/decisions.ts`, for the reviewer's own pull request, each `data-model.md` `PullRequest.state`, and the rules about overall comments, with tests in `tests/core/pull-request-review/decisions.test.ts`
- [X] T038 [US3] Add the approve and request changes decisions to `src/panel/submit-screen.tsx`, `src/extension/messages.ts`, and `src/github/submit-review.ts`, with nothing selected at first (FR-015, FR-017; depends on T037)
- [X] T039 [P] [US3] Test in `tests/panel/submit-screen.test.tsx` and `tests/review/pull-request-review.test.ts` that no decision is ever selected or suggested, that agent output cannot affect it, and that a changed account or version stops the submission (FR-016, FR-017)
- [X] T040 [US3] **Owner**: do checks 8 to 10 in quickstart.md

**Checkpoint**: A review can be completed without opening GitHub

---

## Phase 7: Polish & Cross-Cutting Concerns

- [X] T041 Review the security of the finished feature: the token, text written by other people, the download, and everything that is posted. Fix what is found, and record it in research.md
- [X] T042 [P] Update `README.md`, `docs/manual-testing.md`, and the commands and panel in `specs/001-change-walkthrough/contracts/extension-surface.md` where they changed
- [X] T043 [P] Try the extension's GitHub sign-in in Cursor, or list Cursor as untested in `README.md` (research.md R10). **Owner** if it needs an installation
- [ ] T044 **Owner**, once the source is public: use the feature for your next 10 real reviews, and record SC-001, SC-002, SC-005, and SC-007 in quickstart.md

---

## Dependencies & Execution Order

```text
Setup → Foundational → US1 → Posting trial → US2 → US3 → Polish → /speckit-converge
```

- **US1** needs only the foundation, and is useful without the rest.
- **US2** needs the panel from US1 and the results of the posting trial.
- **US3** needs the submit view from US2.
- Within a phase, tasks run in number order unless marked [P] or a dependency says otherwise. Tests can be written before
  or after the code they check, but both must be finished before the checkpoint.

## Parallel Opportunities

| Phase | Can be done together |
|---|---|
| Foundational | T003 and T004 with T002; tests T006, T008, and T010 alongside later code |
| US1 | T014 and T018 with T012; T020 alongside later code |
| US2 | T026 and T027 after T025; T030 and T033 alongside later code |
| US3 | T039 with T038 |
| Polish | T042 and T043 |

## Implementation Strategy

1. **MVP**: finish User Story 1, then use it on real pull requests. Commenting on GitHub still works in the meantime.
2. **Prove posting first**: do the posting trial before building on assumptions about GitHub.
3. **Add one story at a time**, stopping at each checkpoint for the owner's test.
4. **Commit** at checkpoints, asking the owner before each commit and push.

## Phase 8: Convergence

- [X] T046 When a submission fails, always say that nothing was posted and that the drafts were kept. `src/github/client.ts` and `src/extension/submit-flow.ts` say so for some refusals, but not for a rejected sign-in, missing access, a limit, single sign-on, or a lost connection just before sending. Test each of them per FR-020 (partial)
- [X] T047 Offer the solution as a button when comments cannot be loaded or a review cannot be posted because of the sign-in: open GitHub's approval page for single sign-on, or sign in again after the token was rejected. Only the command that opens a pull request does this now, because `Problem` in `src/extension/messages.ts` has no action per contracts/github.md "Failures" (partial)
