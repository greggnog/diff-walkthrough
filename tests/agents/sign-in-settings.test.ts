import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import { readSignInSettings } from '../../src/agents/claude-code/sign-in-settings.ts';

function read(content?: string) {
  const folder = mkdtempSync(join(tmpdir(), 'diff-walkthrough-settings-'));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  if (content !== undefined) writeFileSync(join(folder, 'settings.json'), content);
  return readSignInSettings(folder);
}

test('reads only how the developer signs in', async () => {
  const settings = {
    apiKeyHelper: 'get-key',
    awsAuthRefresh: 'aws sso login',
    env: { CLAUDE_CODE_USE_BEDROCK: '1', INVALID: 1 },
    hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'run' }] }] },
    permissions: { allow: ['Bash'] },
    enabledPlugins: { 'a@b': true },
    model: 'opus',
  };
  // Some editors on Windows add an invisible character to the start of a file.
  expect(await read(`\uFEFF${JSON.stringify(settings)}`)).toEqual({
    helpers: { apiKeyHelper: 'get-key', awsAuthRefresh: 'aws sso login' },
    env: { CLAUDE_CODE_USE_BEDROCK: '1' },
  });
});

test('continues without a file that is missing or not valid', async () => {
  const nothing = { helpers: {}, env: {} };
  expect(await read()).toEqual(nothing);
  for (const content of ['', '{', 'null', '[]', '"text"'])
    expect(await read(content)).toEqual(nothing);
  expect(await read('{"apiKeyHelper": 5, "env": "text", "awsAuthRefresh": "ok"}')).toEqual({
    helpers: { awsAuthRefresh: 'ok' },
    env: {},
  });
});
