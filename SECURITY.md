# Security

## Report a problem

Please do not open a public issue. Use
[Report a vulnerability](https://github.com/greggnog/diff-walkthrough/security/advisories/new), which only the maintainer
can read. Say what someone could do, and how to reproduce it. Leave out real tokens and private code.

This is a small project without a fixed response time. You will get an answer as soon as possible, and credit for the
report if you want it. Only the newest version gets fixes.

## What matters most

The extension reads code that may be untrusted, and gives it to an AI agent. These would be serious:

- Code under review, or a pull request, that makes the agent change files, run commands, or read files outside the
  repository or ignored by Git
- A GitHub sign-in or an API key that ends up in a log, a saved file, or the agent's input
- A review that is posted without confirmation, or that differs from what was shown
- Text from the code or the agent that runs as code in the panel

An explanation that is wrong, even because of misleading comments in the code, is not a security problem. Please report
it as [a poor explanation](https://github.com/greggnog/diff-walkthrough/issues/new?template=explanation.yml).
