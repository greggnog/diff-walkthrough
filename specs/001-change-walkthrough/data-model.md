# Data Model: Change Walkthrough

**Plan**: [plan.md](./plan.md) | **Spec**: [spec.md](./spec.md)

## Saved file

| Field | Description |
|---|---|
| `walkthrough` | A complete Walkthrough. In excluded files, the text and hashes of blocks are empty. |
| `code.baseTree`, `code.headCommit` | What the changes were compared with, and the commit reviewed (empty for uncommitted changes) |
| `code.hunks`, `code.contents` | The diff and the reviewed version of each included text file |

## ChangeSet

The changes selected for review.

| Field | Description |
|---|---|
| `source` | `uncommitted`, `branch` (`base`, `head`, `mergeBase`), or `commit` (`sha`, `parent`, `isMerge`). Branches use full names, such as `refs/heads/main`. |
| `repoRoot` | Folder of the repository |
| `files` | List of ChangedFile |
| `commits` | SHA and message of each commit included; empty for uncommitted changes |
| `fingerprint` | Hash of the source and all block hashes |

## ChangedFile

| Field | Description |
|---|---|
| `oldPath`, `newPath` | Old is empty for added files; new is empty for deleted files |
| `kind` | `added`, `modified`, `deleted`, `renamed`, `binary`, or `submodule` |
| `status` | `included`, or `excluded` with a reason: `generated`, `binary`, `submodule`, `behind a link`, or `by developer` |
| `blocks` | List of ChangeBlock |

A rename with no content change has no blocks. It appears in the overview's file list as a rename.

## ChangeBlock

A run of adjacent removed and added lines.

| Field | Description |
|---|---|
| `id` | `C1`, `C2`, ... unique within the change set |
| `lines` | Each has `type` (`removed` or `added`), old or new line number, and text |
| `hash` | Hash of the path and lines, used to detect outdated steps |

## Background

| Field | Description |
|---|---|
| `note` | Optional text from the developer |
| `prompts` | Prompts the developer kept: conversation ID, time, and text after editing |

## Walkthrough

| Field | Description |
|---|---|
| `formatVersion`, `id`, `createdAt` | Identity and saved-file version |
| `changeSet`, `background` | What was reviewed, and with what information |
| `agent` | Kind (`claude-code` or `vscode-model`) and model name |
| `state` | See below |
| `overview` | Purpose of the change, and the reason for the order of the steps |
| `steps` | Ordered list of Step |
| `uncovered` | Code references, or whole files that have no blocks, each with a reason, such as `generated`, `binary`, `submodule`, `behind a link`, `excluded`, `no changed lines`, `step failed`, `walkthrough stopped`, or `not explained by the agent` |
| `progress` | Visited step IDs and the current step |

**States**

```text
preparing → outlining → explaining → complete
                 │            │
                 └────────────┴────→ incomplete (cancelled or failed)
```

- `outlining → explaining` happens when an outline passes its checks. Step titles and order are fixed from
  then on (FR-014).
- `explaining → complete` happens when every step is `ready` or `failed`.
- When a walkthrough becomes `incomplete`, the changes of steps that are still `pending`, or all included
  changes if there is no outline, become uncovered.
- An incomplete walkthrough with at least one ready step stays readable until the panel closes. It is not
  saved (FR-024).
- Outdated is not a state. It is worked out by comparing hashes, and shown for the walkthrough and for
  each affected step (FR-026).

## Step

| Field | Description |
|---|---|
| `id`, `title` | Fixed by the outline |
| `refs` | List of CodeReference; at least one |
| `status` | `pending`, `ready`, or `failed` |
| `before` | Old behavior, or empty when there was none |
| `after` | New behavior |
| `why` | Text and ReasonSource |
| `doubleCheck` | List of short items; may be empty |
| `complexity`, `architecture` | Optional notes |

## CodeReference

| Field | Description |
|---|---|
| `blockId` | An existing ChangeBlock |
| `from`, `to` | Optional range of positions within the block, starting at 1 |

## ReasonSource

| Field | Description |
|---|---|
| `kind` | `inferred`, `commit`, `comment`, `document`, `note`, or `prompt` |
| `location` | Where the quote is: a commit SHA, a path, or a conversation ID. Empty for `inferred` and `note`. |
| `quote` | Short exact text from the source. Required unless `kind` is `inferred`. |

## Rules

| Rule | Spec |
|---|---|
| Every reference points to an existing block in an included file, and to a valid range in it | FR-011, SC-002 |
| No changed line belongs to more than one step | FR-010 |
| Lines in steps plus uncovered lines equals all changed lines | FR-012, SC-001 |
| When a step fails, its lines move to `uncovered` | FR-012 |
| `before`, `after`, and `why` have at most two sentences and 400 characters each | FR-017 |
| A `before` is present if the step's references include removed lines | FR-015 |
| A source quote must be found in a source of its `kind`, otherwise the reason becomes `inferred`. `location` is where it was found, even if the agent named another place. For a comment or document, the agent must name the file | FR-018 |
