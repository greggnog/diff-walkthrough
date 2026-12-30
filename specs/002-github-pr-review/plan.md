# Implementation Plan: GitHub Pull Request Review

**Branch**: `main` (no feature branch, as the constitution allows) | **Date**: December 2026 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/002-github-pr-review/spec.md`

## Summary

Reviewers paste a github.com pull request link, get a walkthrough, draft comments on its lines, and submit a
review.

The extension downloads the two versions that GitHub compares into a private Git folder of its own. From there,
a pull request is read, checked, explained, and shown by the same code as a commit. A small GitHub client adds
what Git does not have: the pull request's details, existing comments, and submitting a review in one request.

## Technical Context

**Language/Version**: TypeScript 7 in strict mode, running on VS Code's built-in Node.js

**Primary Dependencies**: No new ones. GitHub is called with the built-in `fetch`, and its answers are checked
with Zod.

**Storage**: JSON files in VS Code's global storage folder for pull request walkthroughs and drafts. Downloads are
temporary.

**Testing**: Vitest with a scripted GitHub and local Git repositories. Automated tests never contact GitHub.

**Target Platform**: Unchanged: VS Code 1.105 or later on Windows, macOS, and Linux. Git 2.31 or later for pull
requests.

**Project Type**: Desktop editor extension

**Performance Goals**: The start screen appears within 10 seconds for repositories up to 50 MB. Larger ones show
progress and can be cancelled.

**Constraints**: The GitHub token is never written to disk, logs, or a command line. Nothing is posted without the
reviewer's confirmation.

**Scale/Scope**: One host, one new command, one new panel view, up to 10,000 changed lines as before

Nothing is left to clarify. What can only be proven by posting to GitHub is listed in
[research.md](./research.md) (R11) and tried before Story 2 begins.

## Constitution Check

*Checked against version 1.1.0 before research and again after design. Result both times: pass, with no
exceptions.*

| Principle | How the design meets it |
|---|---|
| I. Grounded in the Diff | The same checks as other walkthroughs. Totals are also compared with GitHub's (R2). |
| II. The Reviewer Stays in Control | The submit view shows everything that will be posted, with no decision selected. Agents get no GitHub tools or token. The reviewer's repository is never touched (R1). |
| III. Portable Core | The GitHub client imports neither VS Code nor agent code. It receives its token through a function. No support for other hosts is built or prepared. |
| IV. Private and Transparent | GitHub is contacted only for the pasted pull request. Sign-in is VS Code's own (R3). The title and description are shown before they are sent to the agent. |
| V. Tested Without a Live Model | GitHub's answers are treated as untrusted, like the agent's. Tests cover malformed, refused, and interrupted ones. |
| VI. Simple, Root-Cause Engineering | No new dependencies. Existing Git code is reused instead of a second way to read changes. |
| Adoption and legal | See R10. Works with Copilot and Claude Code, and needs no app of our own to be approved. |

## Project Structure

### Documentation (this feature)

```text
specs/002-github-pr-review/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── github.md
│   └── extension-surface.md
├── checklists/requirements.md
└── tasks.md              # created later by /speckit-tasks
```

### Source Code (repository root)

New or changed parts only:

```text
src/
├── core/
│   ├── git/              # reading a pull request's two versions; safe settings for downloads
│   ├── walkthrough/      # pull request source and reasons
│   ├── pull-request-review/ # new: drafts, which lines accept comments, moving drafts to a new version
│   └── store/            # drafts and the record of a submission
├── github/               # new: links, client, download. No VS Code API and no agent code.
├── extension/            # command, sign-in, submit
└── panel/                # comments beside lines, submit view

tests/
├── github/               # new: scripted GitHub
└── ...                   # additions next to the existing tests
```

**Structure Decision**: `src/github` is separate from `src/core`, because the core should not depend on one host.
It is compiled without VS Code's types, like the core, so importing the editor's API fails the build.

## Build Order

1. **Foundation**: links, sign-in, GitHub client, and the download, tried from the command line on real pull
   requests.
2. **Story 1**: walkthroughs from a link, including existing comments. This is the first usable version.
3. **Posting trial**: check R11 in a private test repository, before the rest is built on it.
4. **Story 2**: drafts, and posting them as a review with the comment decision.
5. **Story 3**: approve and request changes.

## Risks

| Risk | Response |
|---|---|
| Very large repositories take long to download | Show progress and allow cancelling. VS Code's own repository took 18 seconds. If real use shows a problem, reuse objects from an open local copy. |
| An employer blocks access | Explain it, and link to GitHub's approval page when GitHub provides one. The owner tries this early in Story 1, with a private pull request they're allowed to use. |
| A company proxy lets VS Code through but not Git | Report it separately from access problems, and name Git's proxy setting |
| A review is posted twice | One request holds the whole review, and unclear results are checked first (R6) |
| GitHub changes its interface | Few calls, all in one folder, each answer checked |

## Complexity Tracking

No constitution violations to justify.
