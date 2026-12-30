import { render } from 'preact';
import { act } from 'preact/test-utils';
import { beforeEach, expect, test } from 'vitest';
import type {
  ExtensionMessage,
  PanelMessage,
  Problem,
  SubmitReadyView,
  WalkthroughView,
} from '../../src/extension/messages.ts';
import { App, type SavedState } from '../../src/panel/app.tsx';

let root: HTMLElement;
let sent: PanelMessage[];
let saved: SavedState | undefined;

function open(): void {
  root = document.createElement('div');
  document.body.replaceChildren(root);
  const host = {
    send: (message: PanelMessage) => sent.push(message),
    load: () => saved,
    save: (state: SavedState) => (saved = state),
  };
  void act(() => render(<App host={host} />, root));
  receive({ type: 'showWalkthrough', walkthrough });
  receive({ type: 'drafts', drafts: [], unreadable: 0 });
}
function receive(data: ExtensionMessage): void {
  void act(() => void window.dispatchEvent(new MessageEvent('message', { data })));
}
const text = () => root.textContent.replace(/\s+/g, ' ');
const find = (label: string) =>
  [...root.querySelectorAll('button')].find((item) => item.textContent.trim().startsWith(label));
function click(label: string): void {
  const button = find(label);
  if (!button) throw new Error(`There is no "${label}" button in: ${text()}`);
  void act(() => button.click());
}
const overall = () => root.querySelector<HTMLTextAreaElement>('#overall')!;
function write(value: string): void {
  void act(() => {
    overall().value = value;
    overall().dispatchEvent(new InputEvent('input', { bubbles: true }));
  });
}

const walkthrough: WalkthroughView = {
  title: 'Pull request #7',
  details: '',
  agent: 'Scripted',
  state: 'complete',
  files: [],
  steps: ['s1', 's2', 's3'].map((id) => ({
    step: { id, title: id, refs: [], status: 'pending' as const },
  })),
  uncovered: [{ path: 'c.ts', reason: 'excluded', changedLines: 1, canShow: true }],
  visited: ['s1'],
  outdated: { walkthrough: false, steps: [] },
  isSaved: true,
};
const ID = '00000000-0000-4000-8000-000000000001';
const location = { path: 'a.ts', side: 'before' as const, startLine: 2, line: 4 };
const ready: SubmitReadyView = {
  state: 'ready',
  id: ID,
  pullRequest: 'octo/uploads#7',
  title: 'Limit uploads',
  pullRequestState: 'open',
  decisions: [{ decision: 'comment' }, { decision: 'approve' }, { decision: 'request changes' }],
  version: 'bbbbbbb',
  account: 'octocat',
  drafts: [{ id: ID, location, original: location, lineText: 'x', body: 'Why <b>100</b>?' }],
  leftOut: 0,
  hasNewerVersion: false,
  hasPendingReview: false,
};
const show = (more: Partial<SubmitReadyView> = {}) =>
  receive({ type: 'showSubmit', submit: { ...ready, ...more } });
const radio = (value: string) => root.querySelector<HTMLInputElement>(`input[value="${value}"]`)!;
const choose = (value: string) => void act(() => radio(value).click());
const post = () =>
  [...root.querySelectorAll('button')].find((item) => item.textContent.endsWith(' as octocat'))!;
const submitted = () => sent.filter(({ type }) => type === 'submitReview');

beforeEach(() => {
  sent = [];
  saved = undefined;
  open();
  click('Submit review');
});

test('shows everything that will be posted, and what was not read', () => {
  expect(sent.at(-1)).toEqual({ type: 'openSubmit', isNew: false });
  show();
  for (const part of [
    'octo/uploads#7: Limit uploads',
    'bbbbbbb',
    'octocat',
    'You have not opened 2 of 3 steps. 1 change listed under "Not covered".',
    'a.ts (old lines 2 to 4)',
    'Why <b>100</b>?',
  ]) {
    expect(text()).toContain(part);
  }
  expect(submitted()).toEqual([]);
  write('Overall');
  choose('comment');
  click('Post comments as octocat');
  expect(submitted()).toEqual([
    {
      ...{ type: 'submitReview', viewId: ID, decision: 'comment', body: 'Overall' },
      useOlderVersion: false,
    },
  ]);
});

test('no key posts anything from a field', () => {
  show({ hasNewerVersion: true });
  // Without a form, Enter in a field cannot select the button.
  expect(root.querySelector('form')).toBeNull();
  for (const init of [{ key: 'Enter' }, { key: 'Enter', ctrlKey: true }]) {
    void act(
      () => void overall().dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true })),
    );
  }
  expect(submitted()).toEqual([]);
});

test('needs a comment, a decision about newer commits, and no unfinished review', () => {
  show({ drafts: [] });
  choose('comment');
  expect(post().disabled).toBe(true);
  write('  ');
  expect(post().disabled).toBe(true);
  write('Fine');
  expect(post().disabled).toBe(false);

  show({ id: ID.replace(/1$/, '2'), hasNewerVersion: true });
  choose('comment');
  expect(post().disabled).toBe(true);
  void act(() => root.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
  click('Post comments');
  expect(submitted()).toMatchObject([{ useOlderVersion: true }]);
  // The next view asks again.
  show({ hasNewerVersion: true });
  choose('comment');
  expect(post().disabled).toBe(true);

  show({ id: ID.replace(/1$/, '3'), hasPendingReview: true });
  choose('approve');
  expect(post().disabled).toBe(true);
  expect(text()).toContain('You started a review of this pull request on GitHub');
});

test('no decision is selected or suggested, and every view asks again', () => {
  const selected = () => root.querySelectorAll('input[type=radio]:checked').length;
  show();
  expect(selected()).toBe(0);
  expect(post().disabled).toBe(true);
  expect(text()).toContain('Choose a decision first.');
  choose('approve');
  expect(post().textContent).toBe('Approve as octocat');
  expect(post().disabled).toBe(false);
  // For example, because GitHub refused it.
  show({ id: ID.replace(/1$/, '2'), problem: { message: 'Refused.', whatToDo: 'Look.' } });
  expect(selected()).toBe(0);
  expect(post().disabled).toBe(true);
});

test('a request for changes needs an overall comment', () => {
  show();
  choose('request changes');
  expect(post().textContent).toBe('Request changes as octocat');
  expect(post().disabled).toBe(true);
  expect(text()).toContain('says what has to change');
  write('Please add a test');
  click('Request changes as');
  expect(submitted()).toMatchObject([{ decision: 'request changes', body: 'Please add a test' }]);
});

test('says why a decision is not possible, and that a pull request is merged', () => {
  const blocked = 'GitHub does not let you approve your own pull request.';
  show({
    decisions: [{ decision: 'comment' }, { decision: 'approve', blocked }],
    pullRequestState: 'merged',
  });
  expect(radio('approve').disabled).toBe(true);
  expect(radio('comment').disabled).toBe(false);
  expect(text()).toContain(blocked);
  expect(text()).toContain('already merged');
});

test('says what will not be posted', () => {
  show({ leftOut: 2 });
  expect(text()).toContain('2 drafts will not be posted');
});

test('keeps the overall comment until it is posted', () => {
  show();
  write('My summary');
  open();
  expect(sent.at(-1)).toEqual({ type: 'openSubmit', isNew: false });
  show({ problem: { message: 'Refused.', whatToDo: 'Look.' } });
  expect(text()).toContain('Refused.');
  expect(overall().value).toBe('My summary');

  receive({ type: 'showSubmit', submit: { state: 'sending' } });
  expect(post()).toBeUndefined();
  receive({ type: 'showSubmit', submit: { state: 'posted' } });
  expect(text()).toContain('Your review was posted.');
  click('Open it on GitHub');
  expect(sent.at(-1)).toEqual({ type: 'openOnGitHub', isReview: true });
  click('Write another review');
  expect(sent.at(-1)).toEqual({ type: 'openSubmit', isNew: true });
  show();
  expect(overall().value).toBe('');
});

test('has a button for problems with the sign-in', () => {
  const problem = { message: 'Signed out.', whatToDo: 'Sign in.' };
  const url = 'https://github.com/orgs/octo/sso';
  const fail = (solution: Problem['solution']) =>
    receive({
      type: 'showSubmit',
      submit: { state: 'failed', problem: { ...problem, ...(solution && { solution }) } },
    });
  fail(undefined);
  expect(find('Sign in to GitHub')).toBeUndefined();
  fail({ kind: 'sign in' });
  click('Sign in to GitHub');
  expect(sent.at(-1)).toEqual({ type: 'signIn' });
  fail({ kind: 'approve', url });
  click('Approve on GitHub');
  expect(sent.at(-1)).toEqual({ type: 'approveSignIn', url });

  receive({
    type: 'comments',
    comments: { state: 'failed', problem: { ...problem, solution: { kind: 'sign in' } } },
  });
  click('Other comments');
  expect(find('Sign in to GitHub')).toBeDefined();
  click('Try again');
  expect(sent.at(-1)).toEqual({ type: 'loadComments' });
});

test('offers only a check while the result is unclear, then returns the text', () => {
  const problem = { message: 'Not known.', whatToDo: 'Check.' };
  receive({ type: 'showSubmit', submit: { state: 'unclear', problem, isChecking: false } });
  expect(post()).toBeUndefined();
  click('Check on GitHub');
  expect(sent.at(-1)).toEqual({ type: 'checkSubmission' });
  receive({ type: 'showSubmit', submit: { state: 'unclear', problem, isChecking: true } });
  expect(find('Checking')!.disabled).toBe(true);
  show({ body: 'From before the restart' });
  expect(overall().value).toBe('From before the restart');
});
