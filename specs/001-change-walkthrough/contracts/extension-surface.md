# Contract: Commands, Settings, and Panel Messages

## Commands

| Command | Title | Where |
|---|---|---|
| `diffWalkthrough.reviewUncommitted` | Walk Through Uncommitted Changes | Command Palette and Source Control title bar |
| `diffWalkthrough.reviewBranch` | Walk Through a Branch | Command Palette |
| `diffWalkthrough.reviewCommit` | Walk Through a Commit | Command Palette |
| `diffWalkthrough.reviewPullRequest` | Walk Through a Pull Request | Command Palette. Added by [GitHub Pull Request Review](../../002-github-pr-review/contracts/extension-surface.md), with its own panel pages and messages |
| `diffWalkthrough.openSaved` | Open a Saved Walkthrough | Command Palette |
| `diffWalkthrough.deleteAll` | Delete All Saved Walkthroughs | Command Palette; asks to confirm |

## Settings

| Setting | Default | Description |
|---|---|---|
| `diffWalkthrough.maxChangedLines` | `10000` | Largest change to send. A lower limit applies if the agent cannot accept this much. |
| `diffWalkthrough.generatedFiles` | Lock files, `dist/**`, `*.min.*`, and similar | Files left out by default |
| `diffWalkthrough.claudePath` | Empty | Path to `claude`, if it is not found automatically. A workspace cannot set this. |

## Panel screens

1. **Start**: agent choice, files with checkboxes, size against the limit, background note, and any prompts
   found. Nothing is sent until the developer selects Start.
2. **Walkthrough**: overview, step list, current step with its diff, and uncovered changes.

## Messages from the panel to the extension

| Message | Data |
|---|---|
| `ready` | None. Sent when the panel loads, and answered with the full current state |
| `start` | Agent ID, excluded paths, note, and the ID and edited text of each prompt that was kept |
| `cancel` | None. Stops a running walkthrough, or closes the start screen |
| `visitStep` | Step ID |
| `showMoreLines` | Step ID, path, and range of diff rows |
| `openInEditor` | Step ID, path, and `comparison` or `file` |
| `createNew` | None. Reviews the same branch, commit, or uncommitted changes again, in a new panel |
| `deleteWalkthrough` | None. Asks to confirm, deletes the saved file, and closes the panel |

The extension checks every message against a schema, and accepts only paths in the change set, or in the given step.

## Messages from the extension to the panel

| Message | Data |
|---|---|
| `showStart` | What is being reviewed, agents and the one used last time, files, limit, and the size of commit messages. Sent again when VS Code's models change, and when prompts have been found |
| `showWalkthrough` | The full current state, also used when reopening |
| `stepChanged` | One step with its colored diff lines |
| `stateChanged` | State, visited steps, uncovered changes, and whether it is saved |
| `lookedUp` | The file that the agent just looked at, or that it searched the code. Never logged |
| `outdated` | Whether the code changed, and the affected step IDs |
| `showError` | What failed and what to do |

## Keyboard

Every control can be reached with Tab. `Alt+Right` and `Alt+Left` move between steps while the panel has
focus. Newly finished steps are announced to screen readers without moving focus.
