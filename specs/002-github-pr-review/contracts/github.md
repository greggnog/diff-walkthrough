# Contract: GitHub

Everything the extension asks of github.com. Anything not listed here is not allowed.

## Links

Accepted: `https://github.com/<owner>/<repo>/pull/<number>`, and the same link without its `https://`,
starting with `github.com/` or `www.github.com/`, with or without anything after it, such as `/files`,
`/commits/...`, `?...`, or `#...`. Spaces around it are ignored. Other hosts, `http`, and links that contain a user name
or password are refused.

## Calls

| # | Purpose | Call | When |
|---|---|---|---|
| 1 | Details and totals | REST `GET /repos/{owner}/{repo}/pulls/{number}` | Link pasted; Start selected; reopened |
| 2 | Merge base | REST `GET /repos/{owner}/{repo}/compare/{base}...{head}` | Link pasted |
| 3 | Commit messages | REST `GET /repos/{owner}/{repo}/pulls/{number}/commits` | Link pasted |
| 4 | Code | Git fetch of two commits over HTTPS | Link pasted |
| 5 | Existing comments | GraphQL `pullRequest.reviewThreads` | Link pasted; reopened |
| 6 | Own reviews, including a pending one, the newest version and state, and whether the account opened it | GraphQL `pullRequest.reviews`, for the signed-in account | Submit view opened; just before submitting; unclear result |
| 7 | Submit | GraphQL `addPullRequestReview` | The reviewer confirms |

Only call 7 changes anything on GitHub. A test checks that no other changing request can be sent.

## Rules

- The token goes only to `api.github.com` and, for call 4, `github.com`. Redirects to another host are refused.
- Each request ends after 30 seconds or on Cancel, even while VS Code's own `fetch` is still preparing it.
- Reading may be repeated once after a connection failure, but not after the time limit. **Call 7 is never repeated automatically.**
- Before a review is posted, and when an unclear result is checked, GitHub's ID of the pull request must be the one that
  was read. An address can lead to another one after a repository is renamed.
- Answers are checked before use. Commit IDs must be full hexadecimal IDs before they reach Git.
- Lists are read to the end, up to 1,000 comment threads. If there are more, the reviewer is told.
- Logs may contain the call number, status, and time taken. They never contain the token, names, text, or code.

## Failures

| Cause | What the reviewer is told |
|---|---|
| Sign-in refused or closed | Nothing was opened. Paste the link again to sign in. |
| 404 | It does not exist, or the named account cannot see it. An organization may need to allow access. |
| 403 with a single sign-on link | The organization needs sign-in approval, with a button to open GitHub's page |
| Token rejected | Sign in again, with a button in an open walkthrough |
| 403 or 429 with a limit | GitHub is limiting requests, and when to try again |
| No connection | What still works offline, and to try again |
| Git cannot connect, but the API can | Git may need its own proxy setting |
| Submission refused, or failed before it was sent | The reason. Nothing was posted, and the drafts are kept. |
| Submission unclear | It is not known whether it was posted, with a button to check |
