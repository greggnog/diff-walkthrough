# Quickstart: Checking GitHub Pull Request Review

Setup and general checks are in [Change Walkthrough's quickstart](../001-change-walkthrough/quickstart.md) and
[manual testing](../../docs/manual-testing.md). Open the project in a new VS Code window for these.

## Automated checks

`npm run typecheck`, `npm run lint`, and `npm test` cover links, the client with a scripted GitHub, downloads from a
local repository, drafts, and submissions, including interrupted ones. None of them contact GitHub.

## Test repository

Checks that post use a private repository made for this, never someone's real pull request. GitHub does not let people
approve their own pull requests, so the test pull requests are opened by a GitHub Actions workflow in that repository.
That needs its setting "Allow GitHub Actions to create and approve pull requests".

## Checks by the project owner

| # | Story | Do this | Expect |
|---|---|---|---|
| 1 | 1 | In a window with no folder open, paste the link of a public pull request | Its details, then a walkthrough with the same file and line counts as GitHub |
| 2 | 1 | Paste a link to a private pull request you're allowed to use, and stop at the start screen | Its details, or a clear message about approval |
| 3 | 1 | With uncommitted changes in an open repository, run `git status` before and after a walkthrough | No difference |
| 4 | 1 | Leave out the description, then start | No reason names the description as its source |
| 5 | 2 | Draft comments on one line, several lines, and a removed line, then restart VS Code | The drafts are there, and nothing is on GitHub |
| 6 | 2 | Post them to the test pull request | One review, with each comment on the right lines |
| 7 | 2 | Push a commit to the test pull request, then open the submit view | It says there are new commits, and asks again |
| 8 | 3 | Submit an approval and a request for changes | GitHub shows the right decisions |
| 9 | 3 | Turn off the network while submitting | Unclear result, then the right answer after checking. Nothing is posted twice. |
| 10 | 3 | Open the submit view on your own pull request | Only commenting is possible, and it says why |
| 11 | 1 | Close the panel, open the saved walkthrough in another window, and open a full comparison | Everything still works, without a new download |

## Measurements

| Criterion | How |
|---|---|
| SC-001, SC-005 | The owner's next 10 real reviews |
| SC-002 | Compare totals on 10 real pull requests. The research trial matched 13 of 13. |
| SC-003, SC-004 | Checks 6 and 9, and the automated tests |
| SC-006 | Check 3 |
| SC-007 | Times in the extension's log |

### Results so far

In December 2026, the project owner walked through 11 public pull requests in .NET projects, with 70 to 429 changed
lines. Nothing was posted on them.

- **SC-001**: not timed yet.
- **SC-002**: met. The numbers of files and changed lines matched GitHub's for all 11.
- **SC-003, SC-004, SC-006**: covered by checks 3, 6, and 9, and by the automated tests.
- **SC-005**: not measured yet, because none of these reviews was submitted.
- **SC-007**: met. Including repeated runs and a private test pull request, 19 of 21 attempts (90%) reached both targets.
  The slowest outline took 36.1 s, and the slowest complete walkthrough 51.8 s. Copilot refused the other 2, because it
  does not let extensions use the chosen model.
