import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { WalkthroughError } from '../../../src/core/errors.ts';
import { createGit } from '../../../src/core/git/run-git.ts';
import { emptyRepo } from '../../fixtures/sample-repo.ts';

afterEach(() => vi.unstubAllEnvs());

const SECRET = 'very-secret';
const env = {
  GIT_CONFIG_COUNT: '1',
  GIT_CONFIG_KEY_0: 'test.value',
  GIT_CONFIG_VALUE_0: SECRET,
};

test('passes extra variables to one call only', async () => {
  const git = createGit(emptyRepo());
  const args = ['config', '--get', 'test.value'];
  expect((await git(args, { env })).toString('utf8').trim()).toBe(SECRET);
  expect((await git(args, { okCodes: [1] })).toString('utf8')).toBe('');
});

test('does not put them in errors', async () => {
  const error: unknown = await createGit(emptyRepo())(['no-such-command'], { env }).catch(
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(WalkthroughError);
  expect(`${String(error)} ${(error as WalkthroughError).whatToDo}`).not.toContain(SECRET);
});

test("ignores the developer's tracing, which could write them to a file", async () => {
  const repo = emptyRepo();
  const names = ['GIT_TRACE', 'GIT_TRACE_SETUP', 'GIT_TRACE_CURL', 'GIT_TRACE2_EVENT'];
  for (const name of names) vi.stubEnv(name, join(repo, name));
  await createGit(repo)(['status'], { env });
  expect(names.filter((name) => existsSync(join(repo, name)))).toEqual([]);
});
