import { existsSync, mkdirSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { downloadCommits, isSupportedVersion, removeLeftovers } from '../../src/github/download.ts';
import { git, sampleRepo } from '../fixtures/sample-repo.ts';
import { asRemote, id, temporaryFolder } from './local-remote.ts';
import { link, TOKEN } from './scripted-github.ts';

const session = { token: TOKEN, account: 'octocat' };
afterEach(() => vi.unstubAllEnvs());

function setUp() {
  const repo = sampleRepo();
  const folder = temporaryFolder();
  const commits = [id(repo, 'main~1'), id(repo, 'feature')];
  return { folder, commits, options: { folder, link, commits, session, remote: asRemote(repo) } };
}

describe('a download', () => {
  test('has only the two commits, checks nothing out, and keeps no token', async () => {
    const { folder, commits, options } = setUp();
    const { repoRoot, delete: remove } = await downloadCommits(options);
    const objects = git(repoRoot, 'cat-file', '--batch-check', '--batch-all-objects');
    const found = objects.split('\n').filter((line) => line.includes(' commit '));
    expect(found.map((line) => line.slice(0, 40)).sort()).toEqual([...commits].sort());
    expect(git(repoRoot, 'rev-parse', '--is-bare-repository').trim()).toBe('true');
    expect(git(repoRoot, 'for-each-ref')).toBe('');
    expect(existsSync(join(repoRoot, 'hooks'))).toBe(false);
    expect(existsSync(join(repoRoot, 'FETCH_HEAD'))).toBe(false);
    const login = Buffer.from(`x-access-token:${TOKEN}`).toString('base64');
    const config = git(repoRoot, 'config', '--list', '--local');
    expect(config).not.toContain(login);
    expect(config).not.toContain(TOKEN);

    await remove();
    expect(readdirSync(folder)).toEqual([]);
  });

  test('works when the developer turns addresses into SSH ones', async () => {
    const { folder, options } = setUp();
    const config = join(folder, 'gitconfig');
    writeFileSync(config, '[url "ssh://git@host.invalid/"]\n\tinsteadOf = file:///\n');
    vi.stubEnv('GIT_CONFIG_GLOBAL', config);
    await expect(downloadCommits(options)).resolves.toBeDefined();
  });

  test('uses only the expected protocol', async () => {
    const { options } = setUp();
    const remote = { ...options.remote, protocol: 'https' };
    await expect(downloadCommits({ ...options, remote })).rejects.toThrow('could not run "fetch"');
  });

  test('that fails or is cancelled leaves nothing behind', async () => {
    const { folder, options } = setUp();
    const missing = { ...options, commits: ['d'.repeat(40)] };
    await expect(downloadCommits(missing)).rejects.toThrow('could not run "fetch"');
    expect(readdirSync(folder)).toEqual([]);

    // This server never answers, so the download is certainly still running when it is cancelled.
    const controller = new AbortController();
    const onDisconnect = vi.fn();
    const server = createServer((socket) => {
      socket.on('error', () => undefined).on('close', onDisconnect);
      socket.resume();
      controller.abort();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const remote = { url: `http://127.0.0.1:${port}/octo/uploads.git`, protocol: 'http' };
    const running = downloadCommits({ ...options, remote, signal: controller.signal });
    await expect(running).rejects.toHaveProperty('name', 'AbortError');
    expect(readdirSync(folder)).toEqual([]);
    // Git's network helper has stopped as well.
    await vi.waitFor(() => expect(onDisconnect).toHaveBeenCalled());
    server.close();
  });

  test('without access or a connection says so', async () => {
    const { options } = setUp();
    // Port 1 is closed on every machine, so this fails without leaving it.
    const remote = { url: 'https://127.0.0.1:1/octo/uploads.git', protocol: 'https' };
    await expect(downloadCommits({ ...options, remote })).rejects.toMatchObject({
      failure: 'git connection',
    });
  });
});

test('leftovers are removed after a day, unless they are in use or not ours', async () => {
  const folder = temporaryFolder();
  const old = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  const add = (name: string, processId?: number, time = old) => {
    mkdirSync(join(folder, name));
    if (processId !== undefined) {
      writeFileSync(join(folder, name, 'diff-walkthrough-process'), String(processId));
    }
    utimesSync(join(folder, name), time, time);
  };
  add('pull-request-aaaaaa');
  add('pull-request-bbbbbb', 2 ** 30);
  add('pull-request-cccccc', process.pid);
  add('pull-request-dddddd', undefined, new Date());
  add('pull-request-notes');
  add('something-else');
  await removeLeftovers(folder);
  expect(readdirSync(folder).sort()).toEqual([
    'pull-request-cccccc',
    'pull-request-dddddd',
    'pull-request-notes',
    'something-else',
  ]);
  await expect(removeLeftovers(join(folder, 'missing'))).resolves.toBeUndefined();
});

test.each([
  ['git version 2.33.1.windows.1', true],
  ['git version 2.31.0', true],
  ['git version 2.30.9', false],
  ['git version 2.39.5 (Apple Git-154)', true],
  ['git version 3.0.0', true],
  ['unknown', false],
])('"%s" is supported: %s', (version, supported) => {
  expect(isSupportedVersion(version)).toBe(supported);
});
