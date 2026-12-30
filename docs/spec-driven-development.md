# Getting Started with Spec-Driven Development

This guide is for developers who are new to spec-driven development. It explains the idea, the tools,
and how to set up a project with GitHub Spec Kit and Claude Code. Apart from the section on joining
an existing project, nothing here depends on this repository.

Commands were checked on Windows with Spec Kit 1.5.2.dev0 in December 2026. Spec Kit changes quickly,
so if a command fails, check `specify init --help` and the
[Spec Kit documentation](https://github.com/github/spec-kit).

## What is spec-driven development?

You write down what you want to build, and why, before any code is written. An AI coding agent then
helps turn that specification into a technical plan, a task list, and finally code. You review the
result of each phase before starting the next.

This catches misunderstandings while they are still cheap to fix, and it leaves a written record of
what was decided. The cost is more work up front, so it suits new features better than one-line fixes.

## The tools

| Tool | What it is | Why you need it |
|---|---|---|
| [uv](https://docs.astral.sh/uv/) | A fast package and project manager for Python. It can install command-line tools in their own isolated environments. | Installs Spec Kit's command-line tool |
| [Spec Kit](https://github.com/github/spec-kit) | GitHub's open source toolkit for spec-driven development | Provides the templates, scripts, and agent commands |
| `specify` | Spec Kit's command-line tool, from the `specify-cli` package | Sets up a project; you rarely need it afterwards |
| [Claude Code](https://claude.com/claude-code) | Anthropic's AI coding agent | Runs the Spec Kit commands. Spec Kit supports other agents too. |
| [Git](https://git-scm.com/) | Version control | Needed to install Spec Kit from GitHub, and to keep a history of your specs |
| [PowerShell 7](https://learn.microsoft.com/powershell/) | The current PowerShell, separate from the version 5.1 built into Windows | Runs Spec Kit's scripts on Windows. Version 5.1 still works with 1.5.2 but is deprecated. |

You don't need to know Python. Spec Kit is written in it, and uv can download a suitable version if
you don't have one.

## Set up a new project

These steps are for Windows and assume that Git and Claude Code are already installed.

### 1. Install uv

```powershell
powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"
```

This downloads uv's official install script and runs it. `-ExecutionPolicy ByPass` allows the script
to run in this one process only; it does not change your system settings. If you prefer a package
manager, use `winget install --id=astral-sh.uv -e`.

Open a new terminal afterwards so that it can find `uv`.

On macOS or Linux, use `curl -LsSf https://astral.sh/uv/install.sh | sh`.

### 2. Install PowerShell 7 (recommended)

```powershell
winget install --id Microsoft.PowerShell -e
```

### 3. Install Spec Kit

```powershell
uv tool install specify-cli --from git+https://github.com/github/spec-kit.git@vX.Y.Z
```

Replace `vX.Y.Z` with a tag from the [releases page](https://github.com/github/spec-kit/releases).
Without the `@vX.Y.Z` part, you get the latest development version, which may differ from the one your
teammates have.

Check that it worked:

```powershell
specify version
```

### 4. Create the project

Run this from the folder that will contain your project:

```powershell
specify init my-project --integration claude --script ps
```

- `my-project` is the name of the folder to create. To use the current folder, replace it with `.`
- `--integration claude` installs the commands for Claude Code.
- `--script ps` installs PowerShell scripts. Use `--script sh` on macOS or Linux.

Older tutorials use `--ai claude`. Current versions reject it with `No such option: --ai`.

### 5. Start version control

```powershell
cd my-project
git init
```

### 6. Open the project in Claude Code

Start Claude Code **in the project folder**, so that it finds the installed commands. Type `/speckit`
to see them.

## Join an existing project

If a repository already contains `.specify/` and `.claude/skills/`, don't run `specify init` again.
Clone it, open the folder in Claude Code, and read `.specify/memory/constitution.md` first.

## The workflow

Type these commands into Claude Code, not the terminal. Read and correct each result before moving on;
mistakes in a spec carry through to the plan, tasks, and code.

### Core commands

| Step | Command | What you get |
|---|---|---|
| 1 | `/speckit-constitution` | The project's lasting rules, such as testing and privacy. Usually written once. |
| 2 | `/speckit-specify` | A spec describing what a feature does and why, without technical choices |
| 3 | `/speckit-plan` | The technical design: architecture, dependencies, and data model |
| 4 | `/speckit-tasks` | An ordered list of small tasks |
| 5 | `/speckit-implement` | The code, built task by task |
| 6 | `/speckit-converge` | A check of the code against the spec, plan, and tasks. Missing work is added to the task list; if there is any, run `/speckit-implement` again. |

Repeat steps 2-6 for each feature. For example, step 2 might start like this:

```text
/speckit-specify Let users export their reading list as a CSV file so they can open it in a spreadsheet.
```

### Optional commands

| When | Command | What you get |
|---|---|---|
| After specify, before plan | `/speckit-clarify` | Questions about unclear parts of the spec, with your answers recorded in it. Worth running whenever the spec has open questions. |
| After plan | `/speckit-checklist` | A checklist for reviewing whether your requirements are complete, clear, and consistent |
| After tasks, before implement | `/speckit-analyze` | A report of contradictions and gaps between the spec, plan, and tasks |

These are the same core and optional groups that `specify init` prints when it finishes.

Command names vary by version and agent. Older guides may show `/speckit.specify` or `/specify`.

## Where things are stored

| Location | Contents |
|---|---|
| `.specify/memory/constitution.md` | The constitution |
| `.specify/templates/`, `.specify/scripts/` | The templates and scripts that the commands use |
| `.claude/skills/speckit-*/` | The commands themselves, as readable Markdown |
| `specs/<number>-<feature>/` | The spec, plan, and tasks for each feature |

Commit all of these so that everyone works from the same documents. Never commit credentials or
personal settings, such as `.claude/settings.local.json`.
