# Research: GitHub Pull Request Review

**Date**: December 2026 | **Plan**: [plan.md](./plan.md)

## R1. Getting the code

**Decision**: Create an empty bare Git repository in the extension's own storage. Fetch only two commits into it,
without history: the merge base and the pull request's newest commit. Delete it when the panel closes. Leftovers
from a crash are deleted after a day, unless the program that made them is still running. The saved
walkthrough keeps both versions of the changed files, because opening the full comparison reads them.

**Rationale**: It works from any window and never touches the reviewer's repository. The existing code for
commits, lookup, and search then works unchanged, with the same limits for agents. Nothing is checked out, so no
file, hook, or filter from the pull request can run.

**Trial** (13 recent public pull requests in 4 repositories: 7 open and 6 merged, 4 of them from forks):

| Repository | Download | Time |
|---|---|---|
| preactjs/preact | 0.4 MB | 0.5 s |
| colinhacks/zod | 7.3 MB | 0.9 s |
| microsoft/vscode-pull-request-github | 52 MB | 3.2 s |
| microsoft/vscode | 97 MB | 18 s |

**Alternatives considered**:

- *GitHub's API for files and diffs*: limited to 3,000 files, leaves out large diffs, and has no exact search of
  the pull request's version. It would need a second way to read changes.
- *The reviewer's local copy*: rejected in Q1, and fetching into it changes their repository.
- *Downloading files only when needed*: smaller, but every search would download the rest, one request at a time.

## R2. Which versions to compare

**Decision**: Ask GitHub for the merge base of the pull request's base and newest commit, and compare that with the
newest commit. Compare the resulting totals of files, added lines, and removed lines with GitHub's totals, and tell
the reviewer if they differ.

**Rationale**: This is the comparison GitHub shows. In the trial, all three totals matched for 13 of 13 pull
requests. Both commits were
fetched from the base repository, including for forks, so a deleted fork should work too. The trial had none.

**Check of the finished code** (December 2026): the totals matched for 11 of 11 public pull requests, including two whose
forks were deleted. Eight took 1.3 to 2.8 seconds and two took about 6 seconds. One in microsoft/vscode, a very large
repository, took 17 seconds, which is over the 10-second goal in plan.md. The size of the repository decides this, not
the size of the change. The progress notification can be cancelled.

The request for existing comments was also tried on four of them. One had comments: 6 threads, all placed on a line.

## R3. Sign-in

**Decision**: Use VS Code's built-in GitHub sign-in with the `repo` permission. Ask for it only after a link is
pasted. Keep the token in memory only.

**Rationale**: `repo` is the only permission of this kind that can read private pull requests and post reviews. It
also allows more than this feature uses, such as pushing code. GitHub has nothing narrower for this kind of
sign-in, so the README has to say so.

VS Code signs in with its own GitHub app, whichever extension asks. An organization that has already approved
VS Code for the GitHub Pull Requests extension should therefore not have to approve ours. This follows from
VS Code's source code and still has to be confirmed with a real organization.

**Alternatives considered**:

- *Our own GitHub App*: narrower permissions, but every organization would have to install it, and we would have
  to run and secure it. That would hold back adoption.
- *Personal access tokens*: the extension would have to store a secret, which FR-002 rules out.
- *The `gh` command-line tool*: an extra installation for most people.

## R4. Passing the token to Git

**Decision**: Pass it as a Git setting through environment variables of that one process, limited to
`https://github.com/`. Turn off credential helpers, redirects, and every protocol except HTTPS. Remove Git's
tracing variables, which could write the token to a log. Keep the developer's other settings, because a proxy or
certificate may need them. The exception is settings that turn GitHub's addresses into SSH ones: these are common, and
would bypass the sign-in, so the exact address is mapped to itself.

**Rationale**: Command lines are visible to other programs, and settings files stay on disk. This needs Git 2.31,
from 2021. Older versions get a message asking to update.

## R5. Calling GitHub

**Decision**: Use the built-in `fetch`, with Zod checks of every answer. Use REST for the pull request, merge base,
and commit messages. Use GraphQL for existing comments, because only it says whether they are resolved, and for
submitting. All calls are listed in [contracts/github.md](./contracts/github.md).

**Alternatives considered**: GitHub's Octokit library. It is well made and MIT licensed, but there are only seven
calls, and their answers would need checking anyway.

## R6. Submitting without posting twice

**Decision**: Send the decision, overall comment, and all line comments in one request, tied to the version that was
read. Before sending, save a record of the attempt, with the IDs of the account's earlier reviews. If the result is
unclear, look for a review by the same account that is not one of those, with the same version, decision, overall
comment, and number of line comments.

- Found: treat it as posted.
- Not found, and the attempt began less than a minute ago: it could still arrive, so ask to check again later.
- Not found after that: offer to submit again.
- Could not check: keep everything, and do not offer to submit until a check succeeds.

**Rationale**: One request either creates the whole review or nothing. GitHub offers no key that makes repeating a
request safe, so the check is needed.

**Alternatives considered**: Building up a pending review on GitHub, one comment at a time. It can fail halfway, and
it could mix with a pending review the reviewer started in the browser.

## R7. Where comments are allowed

**Decision**: Allow comments on changed lines and up to three unchanged lines around them, on one side of the
comparison and within one section of the diff. Other lines shown in the panel say why they cannot be commented on.

**Rationale**: These are the lines in GitHub's own diff, and our diff already uses the same three lines. A location is
a path, a side (before or after), and line numbers, which is also what GitHub expects.

## R8. Existing comments

**Decision**: Load them with the pull request and show them as plain text on their lines. Those on older versions, on
whole files, or on lines not in the walkthrough are listed separately. They are never given to the agent.

**Rationale**: Showing text without rendering it avoids loading images or links from strangers. Keeping other
reviewers' opinions from the agent keeps its explanation independent and sends less of other people's writing.

## R9. Saving

**Decision**: Save pull request walkthroughs in VS Code's global storage, so they can be reopened from any window. Save
drafts per pull request, one file each, separately from walkthroughs.

**Rationale**: Workspace storage does not exist without an open folder. Drafts must survive even when the walkthrough
was stopped, and move to a new walkthrough after new commits. Separate files prevent two windows from overwriting
each other's drafts.

**After new commits**: a draft moves along if its lines have the same text and appear exactly once in the same file and
side of the new diff. Otherwise it is marked, and the reviewer edits, moves, or deletes it.

## R10. Adoption and legal questions

| Topic | Finding |
|---|---|
| Agents | Works with VS Code's models as well as Claude Code, so it does not depend on one agent |
| GitHub's API terms | They allow third-party tools and forbid sharing tokens, excessive requests, and spam. Each user uses their own account, and a review is one request that they confirm. |
| AI-written text | The agent cannot post. A comment that starts from a "Double-check" point must be edited or confirmed by the reviewer. |
| Name and logo | Use "GitHub" only to say what the feature works with. No logo, and the README says that the project is not affiliated with GitHub. |
| Employers' code | As with other walkthroughs, code goes to the agent the user selected. The README reminds users to follow their employer's rules. |
| Editors based on VS Code | Their GitHub sign-in has not been checked. Try Cursor before claiming support. |

The feature adds nothing to what a packaged release waits for (001 R11).

## R11. Confirmed by posting to a test repository

Tried in December 2026 in a private repository made for this purpose, with the project owner's approval.

| Question | Result |
|---|---|
| A pending review from the browser | GitHub refuses a second one and posts nothing. The pending one is unchanged. The extension checks first, and explains. |
| Decisions on draft, closed, and merged pull requests | Comment, approve, and request changes are all accepted. On a draft, only approving was tried. |
| A review tied to an older version | Accepted, and it stays tied to that version. GitHub shows the comments on the right lines of the newest one. |
| One wrong line or file | The whole request is refused, and nothing is posted |
| Download of a private repository with the signed-in account | Works, with the same totals as GitHub |

Also found:

- For a short time after new commits, GitHub's line numbers for existing comments mix two versions. They are used only
  once GitHub says that the comment refers to the version being shown.
- GitHub accepts a request for changes without an overall comment. The extension still asks for one, so that the author
  knows what to change.
- On the reviewer's own pull request, GitHub refuses to approve or request changes.
- The overall comment is stored exactly as it was sent.
- A refusal can come without a reason.
- The finished code was tried too: a normal review, a wrong line, and an answer that was dropped on purpose. The dropped one
  was found by the check, and was on GitHub once.

## R12. Security review (December 2026)

A review of everything this feature added: the token, text written by other people, the download, and what is posted. It
was done by the AI agent that wrote most of the code, so it does not replace an independent review. The parts from before
are covered by [the first review](../001-change-walkthrough/research.md).

**Fixed**

| Problem | Fix |
|---|---|
| After a repository is renamed, its old name can be used again. An old walkthrough could then show the address of one pull request and post to another, and look for an unclear review in the wrong place. | GitHub's own ID of the pull request is compared before posting and when checking |

**Checked, and no change needed**

- **Token**: it stays with VS Code and is asked for each time. It goes only to `api.github.com`, and to `github.com` for the
  download. Redirects to other hosts are refused. It is not in files, logs, messages, or arguments, and agents never get it.
- **Text from other people**: titles, descriptions, names, and comments are shown as plain text, with hidden characters
  labeled. None of it reaches a notification as a link. Agents get only the title and description, marked as material.
- **Links**: only addresses on `https://github.com` are opened.
- **Download**: only full commit IDs from GitHub are fetched, over HTTPS. Nothing is checked out or run. The developer's
  own Git hooks were tried too, and did not run.
- **Posting**: one request in the whole extension changes anything, and a test checks that. It needs a message from the panel that names
  the view shown, and the content is compared again first. Agents have no way to send that message.
- **Dependencies**: `npm audit` finds no problems in what is shipped.

**Accepted risks**

- The `repo` permission allows more than this extension does. GitHub offers nothing narrower here (R3).
- While Git downloads, the token is in the environment of that process. Other programs of the same user could read it, as
  they could read most of what that user has.
- The developer's own Git settings apply to the download, for proxies and certificates. If they turned off certificate
  checks, that applies here too, as for their other Git commands.
- There is no limit on the size of a download. It can be cancelled, and is deleted with the panel.
- **Delete All Saved Walkthroughs** also deletes the record of a review whose result is unclear. After that, the extension
  can no longer tell whether it was posted.
