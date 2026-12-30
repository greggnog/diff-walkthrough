import { render } from 'preact';
import { act } from 'preact/test-utils';
import { beforeEach, expect, test } from 'vitest';
import type {
  CommentsView,
  ExtensionMessage,
  NewCommits,
  PanelMessage,
  WalkthroughView,
} from '../../src/extension/messages.ts';
import type { ExistingThread } from '../../src/github/threads.ts';
import { App } from '../../src/panel/app.tsx';

let root: HTMLElement;
let sent: PanelMessage[];

beforeEach(() => {
  sent = [];
  root = document.createElement('div');
  document.body.replaceChildren(root);
  const host = {
    send: (message: PanelMessage) => sent.push(message),
    load: () => undefined,
    save: () => undefined,
  };
  void act(() => render(<App host={host} />, root));
});

function receive(data: ExtensionMessage): void {
  void act(() => void window.dispatchEvent(new MessageEvent('message', { data })));
}
const text = () => root.textContent.replace(/\s+/g, ' ');
function click(label: string): void {
  const button = [...root.querySelectorAll('button')].find((item) =>
    item.textContent.trim().startsWith(label),
  );
  if (!button) throw new Error(`There is no "${label}" button in: ${text()}`);
  void act(() => button.click());
}

const thread = (words: string, more: Partial<ExistingThread> = {}): ExistingThread => ({
  path: 'a.ts',
  location: { side: 'after', startLine: 2, line: 2 },
  isResolved: false,
  isOutdated: false,
  comments: [{ author: 'kim', time: '2026-12-01T10:00:00Z', text: words, isPending: false }],
  missingComments: 0,
  ...more,
});
const loaded = (...threads: ExistingThread[]) => ({
  state: 'loaded' as const,
  threads,
  isComplete: true,
});
const walkthrough = (newCommits: NewCommits = 'none'): WalkthroughView => ({
  title: 'Pull request #7',
  details: '',
  agent: 'Scripted',
  state: 'complete',
  overview: { purpose: 'P', orderReason: 'O' },
  files: [{ path: 'a.ts', oldPath: 'a.ts', kind: 'modified' }],
  steps: [
    {
      step: { id: 's1', title: 'Only step', refs: [{ blockId: 'C1' }], status: 'pending' },
      files: [
        {
          path: 'a.ts',
          oldPath: 'a.ts',
          kind: 'modified',
          adds: true,
          removes: true,
          canOpenFile: false,
          rows: [
            { type: 'removed', oldLine: 2, content: [{ text: 'old();' }] },
            { type: 'added', newLine: 2, content: [{ text: 'new();' }] },
          ],
        },
      ],
    },
  ],
  uncovered: [],
  visited: [],
  outdated: { walkthrough: false, steps: [] },
  isSaved: true,
  newCommits,
});

function show(comments: CommentsView, page = '1.'): void {
  receive({ type: 'comments', comments });
  receive({ type: 'showWalkthrough', walkthrough: walkthrough() });
  click(page);
}

test('are below their lines, on the right side', () => {
  const removed = { location: { side: 'before' as const, startLine: 1, line: 2 } };
  show(loaded(thread('About the new line'), thread('About the old line', removed)));
  const rows = [...root.querySelectorAll('.diff tbody tr')].map((row) => row.textContent);
  expect(rows).toHaveLength(4);
  expect(rows[0]).toContain('old();');
  expect(rows[1]).toContain('About the old line');
  expect(rows[1]).toContain('old lines 1 to 2');
  expect(rows[2]).toContain('new();');
  expect(rows[3]).toContain('About the new line');
  expect(text()).toContain('Other comments (0)');
});

test('are plain text, with hidden characters shown', () => {
  show(loaded(thread('<img src=x onerror=alert(1)> **bold** a\u202Eb')));
  expect(root.querySelector('img')).toBeNull();
  expect(text()).toContain('<img src=x onerror=alert(1)> **bold** aU+202Eb');
});

test('are closed when resolved', () => {
  show(loaded(thread('Done', { isResolved: true }), thread('Open')));
  const threads = [...root.querySelectorAll<HTMLDetailsElement>('.thread')];
  expect(threads.map(({ open }) => open)).toEqual([false, true]);
});

test('are listed separately when no step shows their line', () => {
  const far = thread('Far away', { location: { side: 'after', startLine: 90, line: 90 } });
  const old = thread('From before', { isOutdated: true });
  delete old.location;
  const deleted = thread('Someone', { path: 'b.ts', missingComments: 3 });
  deleted.comments[0]!.author = '';
  show({ ...loaded(thread('Here'), far, old, deleted), isComplete: false }, 'Other comments (3)');
  for (const part of ['Far away', 'line 90', 'on an older version, outdated', 'Deleted account']) {
    expect(text()).toContain(part);
  }
  expect(text()).toContain('3 more comments on GitHub');
  expect(text()).toContain('more comments than can be shown');
  expect(text()).not.toContain('Here');
  click('Open the pull request on GitHub');
  expect(sent.at(-1)).toEqual({ type: 'openOnGitHub' });
});

test('say when they could not be loaded', () => {
  const problem = { message: 'GitHub is busy.', whatToDo: 'Wait.' };
  show({ state: 'failed', problem }, 'Other comments (not loaded)');
  expect(text()).toContain('could not be loaded');
  expect(text()).toContain('GitHub is busy. Wait.');
  receive({ type: 'comments', comments: loaded() });
  expect(text()).toContain('Nobody has commented');
});

test('have no page for other kinds of changes', () => {
  receive({ type: 'showWalkthrough', walkthrough: walkthrough() });
  expect(text()).not.toContain('Other comments');
});

test('new commits are shown, with a way to use them', () => {
  receive({ type: 'showWalkthrough', walkthrough: walkthrough() });
  expect(text()).not.toContain('newer commits');
  receive({ type: 'newCommits', newCommits: 'unknown' });
  expect(text()).toContain('GitHub could not be reached');
  receive({ type: 'newCommits', newCommits: 'found' });
  click('Create a new walkthrough');
  expect(sent.at(-1)).toEqual({ type: 'createNew' });
});
