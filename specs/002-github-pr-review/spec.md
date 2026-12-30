# Feature Specification: GitHub Pull Request Review

**Feature Branch**: None. Work happens on `main` for now, as the constitution allows.

**Created**: December 2026

**Status**: Approved (December 2026)

**Input**: User description: "The most common way we get code to review is with a PR link in chat. I would like to make that process easier by: being able to do a diff from a PR link; if reviewing a PR, being able to add individual comments or overall reviews (approve, request changes, etc.) without ever leaving the tool in VS Code."

This feature extends [Change Walkthrough](../001-change-walkthrough/spec.md). Everything in that spec
also applies to walkthroughs of pull requests, unless this one says otherwise. Its requirements are
cited here as "001 FR-…".

## Clarifications

### Session 1 (December 2026)

- Q: Must the pull request's repository already be open in VS Code? → A: No. A link works from any window,
  including one with no folder open.
- Q: Should comments that other people already made be shown? → A: Yes, on their lines, to read only. Replying
  and resolving can come later.
- Q: Can a point under "Double-check" be turned into a draft comment? → A: Yes, when the reviewer asks for it.
  The text is filled in, and the reviewer must edit or confirm it before it is saved as a draft.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Get a walkthrough from a pull request link (Priority: P1)

A teammate posts a pull request link in chat and asks for a review. The reviewer copies the link, pastes
it into the extension, and gets a walkthrough of that pull request. Its title and description are used
to explain why the code changed.

**Why this priority**: This is how most review requests arrive. It is useful on its own, because the
reviewer can still comment on GitHub.

**Independent Test**: Paste the link of a known pull request, start the walkthrough, and confirm that it
covers exactly the changes GitHub shows for that pull request.

**Acceptance Scenarios**:

1. **Given** a link to a pull request the reviewer can open, **When** they paste it, **Then** they see
   its title, author, state, branches, and size, and nothing is sent to an agent yet.
2. **Given** that information, **When** the reviewer starts the walkthrough, **Then** it covers the same
   changes that GitHub shows for the pull request.
3. **Given** a reason taken from the title or description, **When** a step shows it, **Then** the step
   identifies the pull request as the source.
4. **Given** a link to a specific part of a pull request, such as its changed files or one comment,
   **When** the reviewer pastes it, **Then** the whole pull request is used.
5. **Given** a reviewer who is not signed in to GitHub, **When** they paste a link, **Then** they are asked
   to sign in through the editor, and continue with the same link afterwards.
6. **Given** uncommitted work in the open folder, **When** the reviewer walks through a pull request,
   **Then** their files, staged changes, and current branch stay as they were.
7. **Given** a window with another project or no folder open, **When** the reviewer pastes a link, **Then** they
   get the same walkthrough as they would with the pull request's repository open.

---

### User Story 2 - Draft comments while reading (Priority: P2)

While reading a step, the reviewer notices a problem. They select the line, write a comment, and carry on
reading. The comment stays a draft that only they can see until they submit their review.

**Why this priority**: Comments are the main result of a review, and writing them beside the explanation
saves finding the same line again on GitHub. It depends on User Story 1.

**Independent Test**: In a pull request walkthrough, add, edit, and delete comments on several lines,
restart the editor, and confirm that the drafts are intact and that nothing appeared on GitHub. Then post
them, and confirm that each one is on the right line.

**Acceptance Scenarios**:

1. **Given** a step with changed lines, **When** the reviewer selects one line or several adjacent lines,
   **Then** they can write a comment on them.
2. **Given** a draft, **When** the reviewer edits or deletes it, **Then** only their own copy changes.
3. **Given** drafts, **When** the reviewer closes and reopens the walkthrough, **Then** the drafts are
   still there.
4. **Given** a change that no step covers, **When** the reviewer opens it from the list of uncovered
   changes, **Then** they can comment on it too, if it has lines.
5. **Given** drafts, **When** the reviewer chooses to post them, **Then** they first see all of them
   together, and the comments appear on GitHub only after they confirm.
6. **Given** a "Double-check" point, **When** the reviewer chooses to comment on it, **Then** a comment is filled
   in with its text, and it becomes a draft only after they edit or confirm it.
7. **Given** a line that someone already commented on, **When** the reviewer reads its step, **Then** they see that
   comment and its author, clearly different from their own drafts.

---

### User Story 3 - Submit a review (Priority: P3)

After reading, the reviewer writes an overall comment if they want one, chooses to comment, approve, or
request changes, and submits it together with their drafts, as on GitHub.

**Why this priority**: It completes the review without leaving the editor. Before it exists, reviewers can
post comments from the extension and approve on GitHub.

**Independent Test**: Submit one review of each kind to test pull requests, and confirm on GitHub that the
decision, overall comment, and line comments are right.

**Acceptance Scenarios**:

1. **Given** a pull request walkthrough, **When** the reviewer opens the submit view, **Then** no decision
   is selected and none is recommended.
2. **Given** a chosen decision and some drafts, **When** the reviewer submits, **Then** GitHub shows one
   review from them with that decision and those comments.
3. **Given** steps that were not visited or changes that are not covered, **When** the reviewer opens the
   submit view, **Then** it says how many there are, and they can still submit.
4. **Given** the reviewer's own pull request, **When** they open the submit view, **Then** only commenting
   is available, and the view says why.
5. **Given** a review that could not be submitted, **When** the failure is shown, **Then** the drafts and
   overall comment are still there, and trying again does not post anything twice.

---

### Edge Cases

- **Not a pull request link**: the text is not a link, or leads to something else, such as an issue or a
  repository. The reviewer is told what kind of link is needed.
- **Another host**: links to hosts other than github.com are refused, with a message that they are not
  supported yet.
- **No access**: the pull request does not exist, or the account cannot see it. GitHub does not say which,
  so the message covers both, names the signed-in account, and mentions that an organization may need to
  allow access.
- **New commits before starting**: the walkthrough uses the version shown on the start screen. If there is a newer
  one when the reviewer selects Start, they are told, and choose which one to use before anything is sent.
- **New commits during a review**: the reviewer is told that the walkthrough describes an older version. They
  can keep reading it or create a new one.
- **Drafts after new commits**: drafts are kept. Those whose lines changed or no longer exist are marked, and
  the reviewer decides what happens to each one.
- **New commits when submitting**: the reviewer is told before anything is posted, and must confirm that they
  still want to submit a review of the version they read.
- **Closed, merged, or draft pull requests**: these can be walked through, and their state is shown. Only
  decisions that GitHub accepts for that state are offered.
- **Pull requests from forks**: these work the same way, including when the fork has been deleted, as long as
  GitHub still shows the changes.
- **Empty description**: the walkthrough uses the title, commit messages, and other sources.
- **Description that tries to direct the agent**: like code, it is treated only as information. It causes no
  action, and never results in a comment or a decision.
- **Very large pull requests**: the size limit in 001 FR-013 applies. If GitHub does not provide all of the
  changes, the reviewer is told, and the missing files are listed as not covered.
- **Lines that GitHub does not accept comments on**: the reviewer learns this when they try to comment, not
  when they submit.
- **Offline or limited by GitHub**: an existing walkthrough and its drafts stay usable. The reviewer is told
  when they can try again, if GitHub says so.
- **Unclear result**: the connection drops while a review is being submitted. The extension checks GitHub for
  the review before it offers to submit again.
- **Existing comments cannot be loaded**: the walkthrough still works, and the reviewer is told that comments are
  missing.
- **Changed account**: the reviewer signs in with another account. The submit view always names the account
  that will be used.
- **Deleting a walkthrough with drafts**: the reviewer is warned that the drafts will be deleted too.

## Requirements *(mandatory)*

### Functional Requirements

**Opening a pull request**

- **FR-001**: Reviewers MUST be able to start by pasting a github.com pull request link, including links to
  a part of the pull request.
- **FR-002**: The system MUST use the editor's GitHub sign-in, ask for it only when it is needed, and
  request only the narrowest access that GitHub offers for it. The README MUST say what that access allows and why it
  is needed. The system MUST NOT ask for, store, or log passwords or tokens.
- **FR-003**: Before anything is sent to an agent, the system MUST show the pull request's title, author,
  state, branches, and version, in addition to what 001 FR-006 requires.
- **FR-004**: Reviewers MUST be able to walk through a pull request from any editor window, including one with no folder open, whether or not they have a local copy of its repository.
  The exceptions are windows in which the editor turns the extension off: folders the reviewer has not trusted, and
  virtual folders.
- **FR-005**: The system MUST NOT change the reviewer's files, staged changes, current branch, existing
  branches, or commits. Anything it downloads MUST be kept apart from their work.

**Walking through a pull request**

- **FR-006**: The walkthrough MUST cover the same changes that GitHub shows for the pull request, and MUST
  record which version of the pull request it describes.
- **FR-007**: The title, description, and commit messages MUST be available to the agent as sources of
  reasons, and steps that use them MUST identify them. The reviewer MUST be able to see the title and
  description, and leave them out, before they are sent.
- **FR-008**: The agent MUST be able to look up related unchanged code from the pull request's version of the
  repository, within the limits of 001 FR-029.
- **FR-009**: The agent MUST NOT receive GitHub access, the reviewer's drafts, or other people's comments. It
  MUST NOT be able to post anything.
- **FR-010**: The system MUST tell the reviewer when the pull request has new commits since the walkthrough was
  created, when they reopen it and before they submit. It MUST also tell them when they select Start and the version
  shown is no longer the newest.

**Commenting**

- **FR-011**: Reviewers MUST be able to add, edit, and delete draft comments on one line or several adjacent
  lines, in steps and in uncovered changes, wherever GitHub accepts a comment.
- **FR-012**: Drafts MUST be saved on the reviewer's machine only, and MUST survive closing the editor. Pull requests with drafts MUST be listed with the saved walkthroughs, even if no
  walkthrough of them was saved, so that the drafts can be continued or deleted. Every
  draft MUST be clearly marked as not posted.
- **FR-013**: The system MUST NOT create comments on its own. When the reviewer asks for it, the system MUST fill
  in a new comment with the text of a "Double-check" point, on lines of that step. The reviewer MUST edit or
  confirm the text before it is saved as a draft.
- **FR-014**: The system MUST show existing line comments from the pull request on the lines they refer to, with
  their author and whether they are resolved. They are read-only. Comments on lines that the walkthrough does not
  contain MUST be listed separately, not left out.

**Submitting**

- **FR-015**: Reviewers MUST be able to submit their drafts and an optional overall comment as one review, with
  one of three decisions: comment, approve, or request changes. Until User Story 3 is built, only the comment
  decision is available.
- **FR-016**: Before submitting, the system MUST show the pull request, its version, the account, the decision,
  and every comment that will be posted. It MUST post only after the reviewer confirms.
- **FR-017**: The system MUST NOT preselect, recommend, or imply a decision, and MUST NOT base one on the
  agent's output.
- **FR-018**: The submit view MUST show how many steps were not visited and how many changes are not covered,
  without preventing submission.
- **FR-019**: If the pull request has new commits, the system MUST say so and ask again before posting. The
  review MUST be recorded on GitHub against the version the reviewer read.
- **FR-020**: If submission fails, the system MUST keep all drafts, say what was and was not posted, and make
  sure that trying again does not post anything twice.
- **FR-021**: After a review is submitted, the system MUST show that it was posted, link to it on GitHub, and
  stop showing its comments as drafts.

**Privacy**

- **FR-022**: The system MUST contact GitHub only to do what the reviewer asked for and to check for new
  commits under FR-010. It MUST send GitHub only the review itself and what is needed to identify the pull
  request.

### Key Entities

- **Pull Request**: a change proposed on GitHub. It has a link, title, description, author, state, base branch,
  and current version. It is a new source for a Change Set.
- **Reviewed Version**: the exact state of the pull request that a walkthrough describes and a review is
  recorded against.
- **Draft Comment**: text the reviewer wrote about specific lines of the reviewed version. It exists only on
  their machine until it is posted.
- **Existing Comment**: a comment that someone already posted on the pull request. It has an author, lines, text,
  and whether it is resolved.
- **Review**: a decision, an optional overall comment, and the draft comments submitted with it.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: With a copied link, a signed-in reviewer can start a walkthrough within 30 seconds, without
  reading documentation.
- **SC-002**: On 10 real pull requests of different kinds, the walkthrough's changes match GitHub's in 100% of
  cases.
- **SC-003**: 100% of posted comments appear on the lines the reviewer selected.
- **SC-004**: Nothing appears on GitHub that the reviewer did not confirm, and no comment is posted twice,
  including when a submission is interrupted.
- **SC-005**: Reviewers can complete at least 9 of 10 real reviews, from pasting the link to submitting the
  decision, without opening GitHub in a browser.
- **SC-006**: Reviewing a pull request leaves the reviewer's files, staged changes, branches, and commits
  exactly as they were.
- **SC-007**: The speed targets in 001 SC-004 are met, counted from when the pull request has been downloaded.

## Assumptions

- Reviewers have a github.com account that can already see the pull request. Sign-in is required even for
  public ones, which keeps one path and avoids GitHub's low limits for anonymous use.
- An employer's GitHub organization may have to approve the sign-in before private pull requests can be opened.
  This is explained to the user when it happens.
- Drafts stay on the reviewer's machine, not as a pending review on GitHub. They cannot be continued in the
  browser.
- A comment is attached to lines. Comments on a whole file are not needed at first, because the overall comment
  can cover them.
- GitHub decides who may review and which decisions are allowed.
- Testing that posts to GitHub uses a test repository, never a real pull request without its owner's consent.

**Out of scope for this feature**

- GitHub Enterprise Server, Azure DevOps, GitLab, Bitbucket, and other hosts
- Replying to, resolving, or editing comments that are already posted
- Lists of pull requests or review requests, and notifications
- Merging, closing, editing, or creating pull requests
- Suggested code changes that the author can apply with one click
- Check results and build status
- Walking through only the commits added since the last review
- Posting the walkthrough itself to GitHub
