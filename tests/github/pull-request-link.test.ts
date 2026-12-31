import { expect, test } from 'vitest';
import { parsePullRequestLink } from '../../src/github/pull-request-link.ts';

const expected = { owner: 'octo-org', repo: 'hello.world', number: 42 };
const base = 'https://github.com/octo-org/hello.world/pull/42';

test.each([
  base,
  `  ${base}\n`,
  `${base}/`,
  `${base}/files`,
  `${base}/changes#diff-abc`,
  `${base}/commits/0123abc`,
  `${base}?notification_referrer_id=1#discussion_r5`,
  base.replace('https://', 'https://www.'),
  base.replace('https://github', 'HTTPS://GitHub'),
  'github.com/octo-org/hello.world/pull/42',
  'www.github.com/octo-org/hello.world/pull/42',
  'GitHub.com/octo-org/hello.world/pull/42',
  '  github.com/octo-org/hello.world/pull/42\n',
  'github.com/octo-org/hello.world/pull/42/files',
  'github.com/octo-org/hello.world/pull/42?x=1#y',
])('reads "%s"', (link) => {
  expect(parsePullRequestLink(link)).toEqual(expected);
});

test('reads names of managed accounts', () => {
  expect(parsePullRequestLink('https://github.com/sam_corp/x/pull/1').owner).toBe('sam_corp');
});

test.each([
  '',
  'octo-org/hello.world#42',
  'please review',
  'https://github.com/octo-org/hello.world',
  'https://github.com/octo-org/hello.world/issues/42',
  'https://github.com/octo-org/hello.world/pulls',
  'https://github.com/octo-org/hello.world/pull/new',
  'https://github.com/octo-org/hello.world/pull/0',
  'https://github.com/octo-org/%2e%2e/pull/42',
  'https://github.com/octo%20org/x/pull/42',
  'https://github.com/--upload-pack/x/pull/42',
  'http://github.com/octo-org/hello.world/pull/42',
  'https://user:secret@github.com/octo-org/hello.world/pull/42',
  'file:///octo-org/hello.world/pull/42',
  'github.com/octo-org/hello.world',
  'github.com/octo-org/hello.world/pull/0',
  'github.com:8443/octo-org/hello.world/pull/42',
  'github.com.evil.org/octo-org/hello.world/pull/42',
])('refuses "%s"', (link) => {
  expect(() => parsePullRequestLink(link)).toThrow('not a link to a pull request');
});

test.each([
  'https://github.com.example.org/o/r/pull/1',
  'https://github.example.com/o/r/pull/1',
  'https://gitlab.com/o/r/pull/1',
  'https://github.com:8443/o/r/pull/1',
])('does not accept another host: "%s"', (link) => {
  expect(() => parsePullRequestLink(link)).toThrow('not supported yet');
});
