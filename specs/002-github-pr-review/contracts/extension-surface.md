# Contract: Additions to Commands and Panel

Adds to the [contract of Change Walkthrough](../../001-change-walkthrough/contracts/extension-surface.md).

## Command

| Command | Title | Where |
|---|---|---|
| `diffWalkthrough.reviewPullRequest` | Walk Through a Pull Request | Command Palette, with or without an open folder |

It asks for the link. If the clipboard holds a pull request link, that link is already filled in. The clipboard is read
only when the command runs, and anything else in it is ignored.

**Open a Saved Walkthrough** also lists pull requests, in every window, including those that have only drafts. Choosing
one of those opens the pull request again, or deletes its drafts after asking. **Delete All Saved Walkthroughs** also deletes
pull request walkthroughs, and says how many drafts will be lost.

There are no new settings.

## Panel

1. **Start**: also shows the title, author, state, branches, and version, and lets the reviewer leave out the title or
   description.
2. **Walkthrough**: also shows existing comments and drafts under their lines. Lines can be selected with the mouse or
   keyboard to comment on them. Uncovered changes can be opened and commented on. "Double-check" points have a
   **Comment on this** button.
   **Your drafts** lists every draft, including those whose lines are not in this version. Unsaved text is kept while
   the panel is hidden, but VS Code cannot ask before the tab is closed, so the editor says that it would be lost.
3. **Submit**: the account, pull request, version, decision, overall comment, every draft with its lines, steps not
   visited, and changes not covered. The button names the action and account, such as "Request changes as octocat".

Everything written by other people is shown as plain text.

If the page of any walkthrough does not load within 10 seconds of being shown, a message says to restart VS Code.

## Messages from the panel to the extension

| Message | Data |
|---|---|
| `start` | Also: whether to use the title and the description, and whether the reviewer chose the older version |
| `saveDraft` | ID of the editor, which becomes the ID of a new draft, draft ID if it exists, location, and text. Without a location, a draft keeps its old lines |
| `deleteDraft` | Draft ID |
| `showUncovered` | Path of an uncovered file |
| `openSubmit` | Whether to leave the result of the last review. Checks for new commits and a pending review |
| `submitReview` | ID of the view that the reviewer confirmed, decision, and overall comment. Also whether they confirmed that there are newer commits |
| `checkSubmission` | None. Checks an unclear result |
| `loadComments` | None. Tries again after existing comments could not be loaded |
| `signIn` | None. Asks the reviewer to sign in, then repeats what failed without it |
| `approveSignIn` | GitHub's page for approving the sign-in. Only addresses on github.com are opened |
| `openOnGitHub` | Whether to open the posted review instead of the pull request |

The extension checks that the drafts, account, and version still match what it showed, and that the decision is allowed. If anything differs, it posts
nothing and shows the submit view again.

## Messages from the extension to the panel

| Message | Data |
|---|---|
| `comments` | Existing threads, whether there are more, and whether they are loading or could not be loaded |
| `drafts` | The drafts of the pull request, each with its lines in this version if they are known, and how many files are damaged |
| `draftSaved` | ID of the editor, and the problem if the draft was not saved |
| `uncoveredFile` | The code of a file that no step covers completely |
| `newCommits` | Whether the pull request has a newer version, or that this is unknown |
| `showStart` | Also: the pull request's details, and whether a newer version was found when Start was selected |
| `showSubmit` | The state of the submit view: `loading`, `failed`, `ready` with everything that will be posted, `sending`, `unclear`, or `posted`. After a refusal it is `ready` again, with the reason. `ready` also has the state of the pull request, the allowed decisions, and why others are not allowed |

## Keyboard

Comments can be written, saved, and deleted, and a review submitted, without a mouse. Submitting always needs the button:
no shortcut does it.
