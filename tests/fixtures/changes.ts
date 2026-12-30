import type { FileAccess } from '../../src/core/git/file-access.ts';
import type { ChangeSet } from '../../src/core/walkthrough/model.ts';

/**
 * A change set without a repository. C1 replaces one line, C2 adds four, C3 is in a generated file. There is
 * also a binary file, a rename without changes, and an empty new file.
 */
export const changeSet: ChangeSet = {
  source: { kind: 'uncommitted' },
  repoRoot: '/repo',
  fingerprint: 'f',
  commits: [
    { sha: 'abcdef1234567890', message: 'Retry uploads\n\nThe server drops\nconnections.' },
  ],
  files: [
    {
      oldPath: 'src/upload.ts',
      newPath: 'src/upload.ts',
      kind: 'modified',
      status: { state: 'included' },
      blocks: [
        {
          id: 'C1',
          hash: '1',
          lines: [
            { type: 'removed', line: 5, text: 'await send(file);' },
            { type: 'added', line: 5, text: 'await withRetry(() => send(file));' },
          ],
        },
      ],
    },
    {
      oldPath: null,
      newPath: 'src/retry.ts',
      kind: 'added',
      status: { state: 'included' },
      blocks: [
        {
          id: 'C2',
          hash: '2',
          lines: [1, 2, 3, 4].map((line) => ({ type: 'added', line, text: `line ${line}` })),
        },
      ],
    },
    {
      oldPath: 'package-lock.json',
      newPath: 'package-lock.json',
      kind: 'modified',
      status: { state: 'excluded', reason: 'generated' },
      blocks: [{ id: 'C3', hash: '3', lines: [{ type: 'added', line: 3, text: '{}' }] }],
    },
    {
      oldPath: 'logo.png',
      newPath: 'logo.png',
      kind: 'binary',
      status: { state: 'excluded', reason: 'binary' },
      blocks: [],
    },
    {
      oldPath: 'a.txt',
      newPath: 'b.txt',
      kind: 'renamed',
      status: { state: 'included' },
      blocks: [],
    },
    {
      oldPath: null,
      newPath: 'empty.txt',
      kind: 'added',
      status: { state: 'included' },
      blocks: [],
    },
  ],
};

export const files: FileAccess = {
  readLines: (path) =>
    Promise.resolve(
      path === 'src/retry.ts'
        ? ['/**', ' * Runs work again, because the server', ' * often drops connections.', ' */']
        : undefined,
    ),
  search: () => Promise.resolve({ matches: [], more: false }),
};
