# Data Model: GitHub Pull Request Review

**Plan**: [plan.md](./plan.md) | **Spec**: [spec.md](./spec.md)

This adds to the [data model of Change Walkthrough](../001-change-walkthrough/data-model.md). Saved walkthroughs from
before this feature still open.

## ChangeSet additions

| Field | Description |
|---|---|
| `source` | New kind `pullRequest`: `owner`, `repo`, `number`, `mergeBase`, and `head` (both full commit IDs) |
| `pullRequest` | PullRequest. Present only for that kind, and not part of the fingerprint. |

`repoRoot` is the temporary download. It exists only while the panel that created the walkthrough is open.

## PullRequest

As it was when the walkthrough was created.

| Field | Description |
|---|---|
| `id` | GitHub's own ID, used when submitting |
| `url` | Address on github.com, built from the owner, repository, and number |
| `title`, `description` | Description may be empty |
| `author` | Account name, or empty if the account was deleted |
| `state` | `open`, `draft`, `closed`, or `merged` |
| `baseBranch`, `headBranch` | Names to show. A branch from a fork includes its owner. |
| `totals` | GitHub's counts of files, added lines, and removed lines |
| `missingCommitMessages` | How many commit messages GitHub did not provide. It lists at most 250. |

## Background additions

| Field | Description |
|---|---|
| `useTitle`, `useDescription` | Whether the reviewer let the agent see them. Both are on at first. |

## ReasonSource additions

New kind `pull request`, with `location` `title` or `description`. The quote is checked like any other. If the reviewer
left the text out, it cannot be a source.

## Saved file changes

For pull requests, the saved file is all that is left once the download is deleted:

| Field | Description |
|---|---|
| `code.before` | New. The earlier version of each changed text file, so that the full comparison can still be opened. |
| Excluded files | Keep their text, so that they can still be read and commented on (FR-011). The agent never receives them. |

## CommentLocation

| Field | Description |
|---|---|
| `path` | The file's current path, or its old path if it was deleted. GitHub uses this for both sides. |
| `side` | `before` or `after` |
| `startLine`, `line` | First and last line; the same for a single line |

## DraftComment

| Field | Description |
|---|---|
| `id` | Random ID, also the file name |
| `owner`, `repo`, `number` | The pull request |
| `head` | The version the location refers to |
| `location` | CommentLocation |
| `lineText` | Text of those lines, used to find them after new commits |
| `body` | What will be posted; 1 to 65,536 characters |
| `updatedAt` | Time of the last edit |
| `placement` | `placed`, or `lost` when its lines are not in the version being shown. Worked out each time and not saved, so two windows with different versions do not move each other's drafts. |

```text
(typed or filled in, not saved) → draft → posted, then deleted from this machine
                                    └──→ deleted
```

Text filled in from a "Double-check" point is not a draft until the reviewer saves it.

## ExistingThread

Loaded each time and never saved.

| Field | Description |
|---|---|
| `location` | CommentLocation, or empty for a whole file or an older version |
| `path` | The file, as in CommentLocation |
| `isResolved`, `isOutdated` | As GitHub reports them |
| `comments` | Author, time, and text of each, and whether the reviewer wrote it on GitHub without submitting it |
| `missingComments` | How many are only on GitHub, because a long conversation is not read completely |

## ReviewSubmission

Saved before sending, and deleted once the result is known.

| Field | Description |
|---|---|
| `owner`, `repo`, `number`, `head` | The pull request and version |
| `account` | The account that is submitting |
| `decision` | `comment`, `approve`, or `request changes` |
| `body` | Overall comment; may be empty |
| `drafts` | ID and time of the last edit of each draft included. One that is edited later is kept. |
| `earlierReviews` | GitHub's IDs of the account's reviews from before, so that none of them is taken for this one |
| `startedAt` | GitHub's time just before sending, so that a wrong clock on this machine does not matter |

```text
ready → sending → posted
           ├────→ refused (nothing posted; drafts kept)
           └────→ unclear → checked → posted, or ready again
```

## Rules

| Rule | Spec |
|---|---|
| A location is on one side and within one section of the diff, including its three unchanged lines | FR-011 |
| Every draft in a submission is `placed` and belongs to the submitted version | FR-019, SC-003 |
| `comment` needs an overall comment or at least one draft | FR-015 |
| `request changes` needs an overall comment. This is the extension's rule, not GitHub's. | FR-015 |
| On the reviewer's own pull request, the only decision is `comment` | Story 3 |
| No decision is selected until the reviewer selects one | FR-017 |
| Nothing can be submitted while an earlier attempt is `unclear`, in any window | FR-020, SC-004 |
| Drafts are deleted with the last saved walkthrough of their pull request, after a warning | Edge case |
