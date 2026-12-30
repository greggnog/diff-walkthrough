# Contributing

Thank you for helping. Bug reports, ideas, and reports of poor explanations are as welcome as code.

## Before you write code

- **Small fixes**, such as a bug or a typo: open a pull request.
- **New features or changes in behavior**: open an issue first, so that nobody builds something that does not fit. This
  project follows [spec-driven development](docs/spec-driven-development.md), so a feature starts with a short
  specification in [specs](specs), not with code.

Every change has to respect the project's [principles](.specify/memory/constitution.md). The ones that matter most often:

- The agent cannot change files or run commands, and nothing is posted without the reviewer's confirmation.
- No telemetry. Sign-ins, code, and prompts never appear in logs.
- `src/core` does not depend on VS Code or on a particular agent.
- Fix the cause of a problem, not its symptom. A bug fix in the core comes with a test.

## Set up

You need Node.js 24.5 or later, Git, and VS Code 1.105 or later.

```shell
git clone https://github.com/greggnog/diff-walkthrough.git
cd diff-walkthrough
npm install
```

Press **Ctrl+F5** in VS Code to run the extension. The [manual testing guide](docs/manual-testing.md) explains how to try
it on a sample repository.

## Before you open a pull request

```shell
npm run typecheck
npm run lint
npm test
```

`npm run format` fixes the formatting. These tests need no AI agent and use no quota. If your change affects the panel or
a real agent, also do the parts of the manual testing guide that cover it, and say which ones you did.

You may use AI tools. Read and test what they write, because you are responsible for what you submit.

Contributions are under the project's [MIT license](LICENSE). Do not attach a `.vsix` file that you built. It contains the
Claude Agent SDK, which is not open source.
