# Quickstart: Checking the Change Walkthrough

How to confirm that the feature works. For detailed steps, see
[docs/manual-testing.md](../../docs/manual-testing.md). For formats and rules, see [data-model.md](./data-model.md) and
[contracts/](./contracts/).

## Before you start

- Node.js 24.5 or later, Git, and VS Code 1.105 or later
- Claude Code, installed and signed in. Run `claude --version` to check, and `claude update` if the
  extension reports that it is too old.

```powershell
npm install
npm test          # core and connector tests; no VS Code or live agent needed
npm run build
npm run fixture   # creates a sample repository in a temporary folder and prints its path
```

`npm run test:vscode` runs the few tests that need VS Code. It opens a VS Code window, so only the project
owner runs it, or asks for it to be run.

To run the extension, open the project in VS Code, press `Ctrl+F5`, and open the sample repository in the new
window. Creating a walkthrough uses your Claude Code quota.

The sample repository has uncommitted changes (a modified file, a new file, a deleted function, and an
ignored `.env`), a `feature` branch, and a lock file change.

## Checks

| # | Do this | Expect | Covers |
|---|---|---|---|
| 1 | Run **Walk Through Uncommitted Changes** | The start screen shows the agent, files, and size. `.env` is not listed, and the lock file is unchecked. | Story 1, FR-006 |
| 2 | Select Start | The outline appears first, then steps fill in without changing order | FR-014, SC-004 |
| 3 | Go through the steps | Each shows short text and its own diff. Reasons say "inferred" or name a source. | FR-015 to FR-020 |
| 4 | Look at uncovered changes | The lock file is listed with a reason | FR-012, SC-001 |
| 5 | Switch a step to Result, then open it in the editor | Removed lines disappear, then the comparison opens | FR-020, FR-022 |
| 6 | Run `git status` before and after | The output is identical | FR-027, SC-008 |
| 7 | Edit a reviewed line and save | Its step is marked out of date | FR-026 |
| 8 | Start again, edit a changed file while steps are still arriving, then cancel | The affected step is marked out of date. Finished steps stay readable, and the walkthrough is marked incomplete. | FR-014, FR-026 |
| 9 | Walk through `feature` without checking it out | Only its changes since it left `main` appear | Story 2 |
| 10 | Choose a VS Code model | The walkthrough has the same structure | Story 3 |
| 11 | Change a file with Claude Code, then start | The prompt is offered, and can be edited or removed | Story 4 |
| 12 | Restart VS Code and open the saved walkthrough | It opens in under 2 seconds with progress kept | Story 5, SC-007 |
| 13 | Repeat checks 2 to 5 with only the keyboard, then in a high contrast theme | Everything is reachable and readable | FR-023 |

## Speed and accuracy

- **SC-003**: time how long someone new to the extension takes from deciding to review uncommitted changes to
  selecting Start, without reading documentation. The target is 30 seconds.
- **SC-004**: time the outline and completion for at least 10 walkthroughs of up to 500 changed lines.

SC-005 and SC-006 need people to judge the results. Record SC-006 for 5 trial users before the Marketplace
release. Publishing the source on GitHub does not wait for it. SC-005 is no longer required for a release, and
was not formally measured.

### Results so far

| Date | Change | Agent | Changed lines | Outline | Complete | Steps | Wrong "Before" or "Now" |
|---|---|---|---|---|---|---|---|
| December 2026 | Security fixes, README, and packaging in this project | Claude Code | 332 | 24.2 s | 53.8 s | 9 | 0 |

- **SC-003**: not measured yet.
- **SC-004**: met. 34 of 37 attempts with up to 500 changed lines (92%) reached both targets, with Claude Code or Copilot.
  The slowest outline took 36.1 s, and the slowest complete walkthrough 53.8 s. Of the other 3, one failed because of a
  bug that is now fixed, and Copilot refused two because it does not let extensions use the chosen model. One attempt
  that was canceled by hand is not counted.
- **SC-005**: not formally measured. The project owner judged 1 of 10 real changes, then dropped this as a
  release requirement in January 2027. The pull requests in
  [GitHub Pull Request Review's results](../002-github-pr-review/quickstart.md#results-so-far) do not count here, because
  the reviewer did not know their code beforehand.
- **SC-006**: not measured yet.

### Screen reader

In December 2026, the project owner went through a saved walkthrough with Windows Narrator and reported that it
worked. Other screen readers, such as NVDA, JAWS, and VoiceOver, have not been tried.
