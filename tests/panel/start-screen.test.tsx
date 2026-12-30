import { render } from 'preact';
import { act } from 'preact/test-utils';
import { beforeEach, describe, expect, test } from 'vitest';
import type {
  PanelMessage,
  PromptChoice,
  PullRequestView,
  StartView,
} from '../../src/extension/messages.ts';
import { App, type SavedState } from '../../src/panel/app.tsx';

let root: HTMLElement;
let sent: PanelMessage[];
let saved: SavedState | undefined;

const prompt = (id: string, text: string, more: Partial<PromptChoice> = {}): PromptChoice => ({
  id,
  conversationId: 'c1',
  conversationTitle: 'Uploads',
  time: '2026-01-01T10:00:00.000Z',
  text,
  ledToEdit: true,
  ...more,
});
const prompts = [
  prompt('p1', 'Add retries'),
  prompt('p2', 'yes'),
  prompt('p3', 'What about delays?', { ledToEdit: false }),
  prompt('p4', '<b>Other</b> talk', { conversationId: 'c2', conversationTitle: 'Tests' }),
];
const start: StartView = {
  title: 'Uncommitted changes',
  details: '',
  baseTokens: 0,
  maxChangedLines: 100,
  agents: [{ id: 'a', label: 'Small (Copilot)', tokenLimit: 1000 }],
  files: [
    {
      path: 'a.ts',
      oldPath: 'a.ts',
      kind: 'modified',
      changedLines: 1,
      tokens: 1,
      included: true,
      canInclude: true,
    },
  ],
  prompts,
};

function open(): void {
  root = document.createElement('div');
  document.body.replaceChildren(root);
  const host = {
    send: (message: PanelMessage) => sent.push(message),
    load: () => saved,
    save: (state: SavedState) => (saved = state),
  };
  void act(() => render(<App host={host} />, root));
}
function show(more: Partial<Record<keyof StartView, unknown>> = {}): void {
  const data = { type: 'showStart', start: { ...start, ...more } };
  void act(() => void window.dispatchEvent(new MessageEvent('message', { data })));
}
const text = () => root.textContent.replace(/\s+/g, ' ');
const parts = () =>
  [...root.querySelectorAll('.prompt')].map((item) => ({
    box: item.querySelector('input')!,
    area: item.querySelector('textarea')!,
  }));
function edit(index: number, value: string): void {
  const { area } = parts()[index]!;
  area.value = value;
  void act(() => void area.dispatchEvent(new Event('input', { bubbles: true })));
}
function startedWith(): { id: string; text: string }[] {
  const button = [...root.querySelectorAll('button')].find((item) => item.textContent === 'Start')!;
  void act(() => button.click());
  const message = sent.at(-1)!;
  if (message.type !== 'start') throw new Error('It did not start');
  return message.prompts;
}

beforeEach(() => {
  sent = [];
  saved = undefined;
  open();
});

test('shows prompts by conversation, and names the agent that receives them', () => {
  show();
  expect([...root.querySelectorAll('.prompts h3')].map((title) => title.textContent)).toEqual([
    'Uploads',
    'Tests',
  ]);
  expect(text()).toContain('The selected ones are sent to Small (Copilot)');
  expect(text()).toContain('1 other recent prompt in this conversation');
  expect(root.querySelector('.prompts details')?.hasAttribute('open')).toBe(false);
  expect(root.querySelector('.prompts b')).toBeNull();
});

test('shows prompts when no edit was recognized, without selecting them', () => {
  show({ prompts: [prompt('p1', 'Try 5 times', { ledToEdit: false })] });
  expect(text()).toContain('1 recent prompt in this conversation');
  expect(startedWith()).toEqual([]);
});

test('sends only the selected prompts by default', () => {
  show();
  expect(parts().map(({ box }) => box.checked)).toEqual([true, true, false, true]);
  expect(startedWith().map(({ id }) => id)).toEqual(['p1', 'p2', 'p4']);
});

test('sends what remains, as edited', () => {
  show();
  edit(0, 'Add retries, without the customer name');
  void act(() => parts()[1]!.box.click());
  void act(() => parts()[2]!.box.click());
  edit(3, '  ');
  expect(startedWith()).toEqual([
    { id: 'p1', text: 'Add retries, without the customer name' },
    { id: 'p3', text: 'What about delays?' },
  ]);
});

test('counts only the selected prompts in the size', () => {
  show({ prompts: [prompt('p1', 'x'.repeat(6000))] });
  expect(text()).toContain('too large to send');
  void act(() => parts()[0]!.box.click());
  expect(text()).not.toContain('too large to send');
});

test('can start before the search has finished, without unseen prompts', () => {
  show({ prompts: undefined });
  expect(text()).toContain('Looking for the prompts');
  expect(startedWith()).toEqual([]);
});

test('keeps edits when prompts arrive late or the panel is hidden, and shows nothing if none are found', () => {
  show();
  edit(0, 'Edited');
  void act(() => render(null, root));
  open();
  show();
  expect(parts()[0]!.area.value).toBe('Edited');
  show({ prompts: [] });
  expect(text()).not.toContain('Your prompts');
});

describe('a pull request', () => {
  const pullRequest: PullRequestView = {
    title: 'Limit <b>uploads</b>',
    description: 'First line\nSecond\u200B line',
    author: 'sam',
    state: 'open',
    baseBranch: 'main',
    headBranch: 'sam:feature',
    version: 'abc1234',
    totals: { files: 2, addedLines: 5, removedLines: 1 },
    missingCommitMessages: 0,
    hasNewerVersion: false,
  };
  const click = (label: string) =>
    void act(() =>
      [...root.querySelectorAll('button')].find((item) => item.textContent === label)!.click(),
    );
  const box = (label: string) =>
    [...root.querySelectorAll('label')]
      .find((item) => item.textContent.includes(label))!
      .querySelector('input')!;

  test('shows its details as plain text', () => {
    open();
    show({ pullRequest });
    expect(text()).toContain('Limit <b>uploads</b> open');
    expect(text()).toContain('By sam, from sam:feature into main. Version abc1234.');
    expect(root.querySelector('.description')!.textContent).toBe('First line\nSecondU+200B line');
    expect(text()).not.toContain('does not match GitHub');
    click('Open on GitHub');
    expect(sent.at(-1)).toEqual({ type: 'openOnGitHub' });
  });

  test('says when something is different or missing', () => {
    open();
    const differentTotals = { files: 1, addedLines: 5, removedLines: 1 };
    const more = { author: '', description: ' ', missingCommitMessages: 3, differentTotals };
    show({ pullRequest: { ...pullRequest, ...more } });
    expect(text()).toContain('GitHub counts 2 files, 5 added lines, and 1 removed line.');
    expect(text()).toContain('This walkthrough has 1 file,');
    expect(text()).toContain('did not provide 3 commit messages');
    expect(text()).toContain('There is no description.');
    expect(text()).toContain('By a deleted account');
    expect(text()).not.toContain('Send the description');
  });

  test('lets the reviewer leave out the title or description', () => {
    open();
    show({ pullRequest: { ...pullRequest, description: 'x'.repeat(3000) } });
    // The description alone is over the limit of this agent.
    expect(text()).toContain('This is too large to send.');
    void act(() => box('Send the description').click());
    expect(text()).not.toContain('This is too large to send.');
    click('Start');
    expect(sent.at(-1)).toMatchObject({
      type: 'start',
      pullRequest: { useTitle: true, useDescription: false, useOlderVersion: false },
    });
  });

  test('lets the reviewer choose the version after new commits', () => {
    open();
    show({ pullRequest });
    click('Start');
    expect(text()).toContain('Starting…');
    show({ pullRequest: { ...pullRequest, hasNewerVersion: true } });
    click('Use the newest version');
    expect(sent.at(-1)).toEqual({ type: 'createNew' });
    click('Start with this version');
    expect(sent.at(-1)).toMatchObject({ pullRequest: { useOlderVersion: true } });
  });
});
