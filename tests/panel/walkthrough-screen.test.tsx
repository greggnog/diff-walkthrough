import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type {
  ExtensionMessage,
  FileView,
  PanelMessage,
  StartView,
  StepView,
  WalkthroughView,
} from '../../src/extension/messages.ts';
import { App, type SavedState } from '../../src/panel/app.tsx';

let sent: PanelMessage[];
let saved: SavedState | undefined;
let root: HTMLElement;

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
const close = () => void act(() => render(null, root));

beforeEach(() => {
  sent = [];
  saved = undefined;
  open();
});
afterEach(close);

function receive(data: ExtensionMessage): void {
  void act(() => void window.dispatchEvent(new MessageEvent('message', { data })));
}
const text = () => root.textContent.replace(/\s+/g, ' ');
function button(label: string): HTMLButtonElement {
  const found = [...root.querySelectorAll('button')].find((item) =>
    item.textContent.trim().startsWith(label),
  );
  if (!found) throw new Error(`There is no "${label}" button in: ${text()}`);
  return found;
}
const click = (label: string) => void act(() => button(label).click());
const press = (key: string, target: EventTarget = document.body) =>
  void act(
    () =>
      void target.dispatchEvent(new KeyboardEvent('keydown', { key, altKey: true, bubbles: true })),
  );
const heading = () => root.querySelector('h1')?.textContent;

const upload: FileView = {
  path: 'src/upload.ts',
  oldPath: 'src/upload.ts',
  kind: 'modified',
  adds: true,
  removes: true,
  canOpenFile: true,
  rows: [
    { type: 'gap', from: 0, to: 29, place: 'start', canShow: true },
    { type: 'context', oldLine: 31, newLine: 31, content: [{ text: 'for (;;) {' }] },
    { type: 'removed', oldLine: 32, content: [{ text: 'send(file);' }] },
    {
      type: 'added',
      newLine: 32,
      content: [{ text: 'retry(file);', light: '#112233', dark: '#445566' }],
    },
    { type: 'other', newLine: 33, content: [{ text: 'log();' }] },
  ],
};
const ready = (id: string, title: string, more = {}): StepView => ({
  step: {
    id,
    title,
    refs: [{ blockId: 'C1' }],
    status: 'ready',
    before: 'It stopped.',
    after: 'It calls `retry` again.',
    why: { text: 'Fewer failures.', source: { kind: 'inferred' } },
    doubleCheck: [],
    ...more,
  },
  files: [upload],
});
const pending = (id: string, title: string): StepView => ({
  step: { id, title, refs: [{ blockId: 'C1' }], status: 'pending' },
});
const walkthrough = (more: Partial<WalkthroughView> = {}): WalkthroughView => ({
  title: 'Uncommitted changes',
  details: 'This is a merge commit.',
  agent: 'Claude Code',
  overview: { purpose: 'Retries uploads.', orderReason: 'Helper first.' },
  files: [{ path: 'src/upload.ts', oldPath: 'src/upload.ts', kind: 'modified' }],
  steps: [ready('s1', 'First'), ready('s2', 'Second')],
  outdated: { walkthrough: false, steps: [] },
  state: 'complete',
  visited: [],
  uncovered: [],
  isSaved: false,
  ...more,
});
const show = (more?: Partial<WalkthroughView>) =>
  receive({ type: 'showWalkthrough', walkthrough: walkthrough(more) });

test('asks for the current state when it loads', () => {
  expect(sent).toEqual([{ type: 'ready' }]);
});

describe('the start screen', () => {
  const start: StartView = {
    title: 'Uncommitted changes',
    details: 'Compared with the last commit.',
    baseTokens: 50,
    maxChangedLines: 100,
    agents: [{ id: 'a', label: 'Claude Code', tokenLimit: 1000 }],
    files: [
      {
        path: 'a.ts',
        oldPath: 'a.ts',
        kind: 'modified',
        changedLines: 60,
        tokens: 100,
        included: true,
        canInclude: true,
      },
      {
        path: 'lock.json',
        oldPath: 'lock.json',
        kind: 'modified',
        changedLines: 50,
        tokens: 100,
        included: false,
        canInclude: true,
        reason: 'generated',
      },
      {
        path: 'logo.png',
        oldPath: null,
        kind: 'binary',
        changedLines: 0,
        tokens: 0,
        included: false,
        canInclude: false,
        reason: 'binary',
      },
    ],
  };
  const boxes = () => [...root.querySelectorAll<HTMLInputElement>('input[type=checkbox]')];

  test('starts with the default choices, and says what the agent can read', () => {
    receive({ type: 'showStart', start });
    expect(boxes().map((box) => [box.checked, box.disabled])).toEqual([
      [true, false],
      [false, false],
      [false, true],
    ]);
    expect(text()).toContain('look up related unchanged code');
    expect(text()).toContain('60 changed lines of 100');
    expect(text()).toContain('about 150 tokens');
    expect(text()).toContain('Compared with the last commit.');
    click('Start');
    expect(sent.at(-1)).toEqual({
      type: 'start',
      agentId: 'a',
      excludedPaths: ['lock.json', 'logo.png'],
      prompts: [],
      note: '',
    });
    expect(button('Starting').disabled).toBe(true);
  });

  test('does not start when the choice is too large or empty', () => {
    receive({ type: 'showStart', start });
    void act(() => boxes()[1]!.click());
    expect(text()).toContain('too large to send');
    expect(button('Start').disabled).toBe(true);
    void act(() => boxes()[0]!.click());
    expect(button('Start').disabled).toBe(false);
    void act(() => boxes()[1]!.click());
    expect(button('Start').disabled).toBe(true);
  });

  test('explains why an agent is not available', () => {
    const unavailable = { message: 'Claude Code was not found.', whatToDo: 'Install it.' };
    receive({
      type: 'showStart',
      start: { ...start, agents: [{ ...start.agents[0]!, unavailable }] },
    });
    expect(text()).toContain('Claude Code was not found. Install it.');
    expect(button('Start').disabled).toBe(true);
  });

  const model = { id: 'b', label: 'Small (Copilot)', tokenLimit: 100 };
  const chosen = () =>
    [...root.querySelectorAll<HTMLInputElement>('input[type=radio]')].findIndex(
      (radio) => radio.checked,
    );

  test('chooses the agent from last time, if it is available', () => {
    const agents = [...start.agents, model];
    receive({ type: 'showStart', start: { ...start, agents } });
    expect(chosen()).toBe(0);
    receive({ type: 'showStart', start: { ...start, agents, lastAgentId: 'b' } });
    expect(chosen()).toBe(1);
    receive({ type: 'showStart', start: { ...start, lastAgentId: 'b' } });
    expect(chosen()).toBe(0);
  });

  test('uses the limit of the chosen agent', () => {
    receive({ type: 'showStart', start: { ...start, agents: [...start.agents, model] } });
    expect(button('Start').disabled).toBe(false);
    void act(() => root.querySelectorAll<HTMLInputElement>('input[type=radio]')[1]!.click());
    expect(text()).toContain('of 100 for Small (Copilot)');
    expect(text()).toContain('too large to send');
    expect(button('Start').disabled).toBe(true);
  });

  test('says what to do when there is no agent, until one appears', () => {
    receive({ type: 'showStart', start: { ...start, agents: [] } });
    expect(text()).toContain('No agent is available.');
    expect(button('Start').disabled).toBe(true);
    receive({ type: 'showStart', start });
    expect(text()).not.toContain('No agent is available.');
    expect(button('Start').disabled).toBe(false);
  });

  test('keeps the choices when the panel is hidden, and after a problem', () => {
    receive({ type: 'showStart', start });
    void act(() => boxes()[0]!.click());
    close();
    open();
    receive({ type: 'showStart', start });
    expect(boxes()[0]!.checked).toBe(false);
    receive({ type: 'showError', problem: { message: 'It failed.', whatToDo: 'Try again.' } });
    expect(root.querySelector('[role=alert]')?.textContent).toContain('It failed. Try again.');
    expect(boxes()[0]!.checked).toBe(false);
  });
});

describe('while steps arrive', () => {
  test('shows code in titles as code, without backticks', () => {
    show({ state: 'explaining', steps: [pending('s1', 'Add a `withRetry` helper')] });
    receive({ type: 'stepChanged', step: ready('s1', 'Add a `withRetry` helper') });
    expect(root.querySelector('nav code')?.textContent).toBe('withRetry');
    expect(root.querySelector('[aria-live]')?.textContent).toBe('Finished: Add a withRetry helper');
    click('1. Add a');
    expect(heading()).toBe('Add a withRetry helper');
    expect(root.querySelector('h1 code')?.textContent).toBe('withRetry');
    expect(root.textContent).not.toContain('`');
  });

  test('keeps their order, and shows progress', () => {
    show({ state: 'explaining', steps: [pending('s1', 'First'), pending('s2', 'Second')] });
    const titles = () =>
      [...root.querySelectorAll('nav li')].map((item) => item.textContent.trim());
    expect(titles()).toEqual([
      'Overview',
      '1. First (writing…)',
      '2. Second (writing…)',
      'Not covered (0)',
    ]);
    receive({ type: 'stepChanged', step: ready('s2', 'Second') });
    expect(titles().slice(1, 3)).toEqual(['1. First (writing…)', '2. Second']);
    expect(text()).toContain('Unfinished: 1 of 2 steps ready');
    expect(root.querySelector('[aria-live]')?.textContent).toBe('Finished: Second');
    click('Stop');
    expect(sent.at(-1)).toEqual({ type: 'cancel' });
    receive({
      type: 'stateChanged',
      state: 'incomplete',
      visited: [],
      uncovered: [],
      isSaved: false,
    });
    expect(text()).toContain('This walkthrough is incomplete');
    expect(text()).toContain('not finished');
  });

  test('shows that work goes on between steps', () => {
    vi.useFakeTimers();
    try {
      show({ state: 'outlining', overview: undefined!, steps: [], elapsedMs: 58_000 });
      const wait = (ms: number) => void act(() => void vi.advanceTimersByTime(ms));
      const bar = () => root.querySelector('progress')!;
      expect(text()).toContain('Claude Code is reading the changes…');
      expect(text()).toContain('Preparing the overview · 58 s');
      expect(bar().hasAttribute('value')).toBe(false);
      wait(1000);
      expect(text()).toContain('· 59 s');
      receive({ type: 'lookedUp', lookup: { kind: 'file', path: 'src/net/retry.ts' } });
      expect(text()).toContain('Looked at retry.ts');
      expect(root.querySelector('.lookup span')?.getAttribute('title')).toBe('src/net/retry.ts');
      receive({ type: 'lookedUp', lookup: { kind: 'search' } });
      expect(text()).toContain('Searched the code');

      show({ state: 'explaining', steps: [pending('s1', 'First')], elapsedMs: 61_000 });
      expect(text()).toContain('Writing the steps · 1 min 1 s');
      // Screen readers announce finished steps, but not the time or every lookup.
      expect(root.querySelector('[aria-live]')?.textContent).toBe(
        'The overview is ready, with 1 step.',
      );
      show();
      expect(root.querySelector('.progress')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  test('does not take the focus or change the page', () => {
    show({ state: 'explaining', steps: [pending('s1', 'First'), pending('s2', 'Second')] });
    const focused = document.activeElement;
    receive({ type: 'stepChanged', step: ready('s1', 'First') });
    expect(heading()).toBe('Overview');
    expect(document.activeElement).toBe(focused);
  });
});

describe('a step', () => {
  test('shows its explanation, with optional notes closed', () => {
    show({
      steps: [
        ready('s1', 'First', { complexity: 'One loop.', doubleCheck: ['Is there a delay?'] }),
      ],
    });
    click('1. First');
    expect(text()).toContain('BeforeIt stopped.');
    expect(root.querySelector('dd code')?.textContent).toBe('retry');
    expect(text()).toContain('Fewer failures. Inferred');
    expect(text()).toContain('Double-checkIs there a delay?');
    const notes = [...root.querySelectorAll('details')];
    expect(notes.map((note) => [note.querySelector('summary')?.textContent, note.open])).toEqual([
      ['Complexity', false],
    ]);
    expect(sent.at(-1)).toEqual({ type: 'visitStep', stepId: 's1' });
  });

  test('names the source of a reason, and says when there was no previous behavior', () => {
    const source = { kind: 'commit', location: 'abcdef123456', quote: 'Server drops connections' };
    show({ steps: [ready('s1', 'First', { before: null, why: { text: 'Reason.', source } })] });
    click('1. First');
    expect(text()).toContain('There was no previous behavior.');
    expect(text()).toContain('From commit abcdef1: “Server drops connections”');
    expect(text()).not.toContain('Inferred');
  });

  test('that failed is not shown as explained', () => {
    const failed: StepView = {
      step: { ...pending('s1', 'First').step, status: 'failed' },
      files: [upload],
    };
    show({
      steps: [failed],
      uncovered: [{ path: 'src/upload.ts', reason: 'step failed', canShow: true, changedLines: 2 }],
    });
    click('1. First');
    expect(text()).toContain('could not be explained');
    expect(root.querySelector('dl')).toBeNull();
    click('Not covered');
    expect(text()).toContain('src/upload.ts 2 lines, step failed');
  });

  test('switches between the changes and the result', () => {
    show();
    click('1. First');
    const code = () => [...root.querySelectorAll('td.code')].map((cell) => cell.textContent);
    expect(code()).toEqual(['for (;;) {', 'send(file);', 'retry(file);', 'log();']);
    expect([...root.querySelectorAll('td.sign')].map((cell) => cell.textContent)).toEqual([
      '',
      '−removed',
      '+added',
      'changed, but not part of this step',
    ]);
    click('Result');
    expect(code()).toEqual(['for (;;) {', 'retry(file);', 'log();']);
    expect(button('Result').getAttribute('aria-pressed')).toBe('true');
  });

  test('shows new files as plain code, without a switch', () => {
    const file: FileView = {
      ...upload,
      kind: 'added',
      oldPath: null,
      removes: false,
      rows: [upload.rows[3]!],
    };
    show({ steps: [{ ...ready('s1', 'First'), files: [file] }] });
    click('1. First');
    expect(text()).toContain('New file');
    expect(root.querySelector('tr.added')).toBeNull();
    expect(() => button('Result')).toThrow();
  });

  test('offers only the comparison when the file is not checked out', () => {
    show({ steps: [{ ...ready('s1', 'First'), files: [{ ...upload, canOpenFile: false }] }] });
    click('1. First');
    expect(button('Open comparison')).toBeDefined();
    expect(() => button('Open file')).toThrow();
  });

  test('asks for more lines and for the editor', () => {
    show();
    click('1. First');
    click('Show 20 more lines (30 hidden)');
    expect(sent.at(-1)).toEqual({
      type: 'showMoreLines',
      stepId: 's1',
      path: 'src/upload.ts',
      from: 10,
      to: 29,
    });
    click('Open comparison');
    expect(sent.at(-1)).toEqual({
      type: 'openInEditor',
      stepId: 's1',
      path: 'src/upload.ts',
      target: 'comparison',
    });
    click('Open file');
    expect(sent.at(-1)).toMatchObject({ target: 'file' });
  });

  test('is marked when it is out of date', () => {
    show();
    receive({ type: 'outdated', outdated: { walkthrough: true, steps: ['s1'] } });
    expect(text()).toContain('1. First (out of date)');
    expect(text()).toContain('The code has changed');
  });
});

test('offers another agent when the walkthrough failed before any step was finished', () => {
  const problem = { message: 'The agent stopped.', whatToDo: 'Try another one.' };
  const outdated = { walkthrough: true, steps: [] };
  show({ state: 'incomplete', overview: undefined!, steps: [], problem, outdated });
  expect(text()).not.toContain('Written by');
  expect(text()).not.toContain('Create a new walkthrough');
  click('Choose another agent');
  expect(sent.at(-1)).toEqual({ type: 'createNew' });

  show({ state: 'incomplete', problem });
  expect(text()).toContain('Written by');
  expect(text()).not.toContain('Choose another agent');
  click('Create a new walkthrough');
  expect(sent.at(-1)).toEqual({ type: 'createNew' });

  show({ problem });
  expect(text()).not.toContain('Create a new walkthrough');
});

test('hides the mark at the start of a file, unless the change may have added or removed it', () => {
  const mark = 'U+FEFF';
  const showRow = (row: FileView['rows'][number], kind: FileView['kind'] = 'modified') => {
    show({ steps: [{ ...ready('s1', 'First'), files: [{ ...upload, kind, rows: [row] }] }] });
    if (heading() !== 'First') click('Next');
    expect(text()).toContain('using System;');
  };
  const content = [{ text: '\uFEFFusing System;' }];
  showRow({ type: 'context', oldLine: 1, newLine: 1, content });
  expect(text()).not.toContain(mark);
  showRow({ type: 'added', newLine: 1, content }, 'added');
  expect(text()).not.toContain(mark);
  showRow({ type: 'removed', oldLine: 1, content }, 'deleted');
  expect(text()).not.toContain(mark);
  showRow({ type: 'added', newLine: 1, content });
  expect(text()).toContain(mark);
  showRow({ type: 'context', oldLine: 2, newLine: 2, content });
  expect(text()).toContain(mark);
});

test('names the function next to the lines that are not shown', () => {
  const gap = { type: 'gap', from: 0, to: 29, place: 'start', canShow: true } as const;
  const rows: FileView['rows'] = [{ ...gap, within: 'sendAll' }];
  show({ steps: [{ ...ready('s1', 'First'), files: [{ ...upload, rows }] }] });
  click('Next');
  expect(root.querySelector('.gap')?.textContent).toMatch(/hidden\)\s*in sendAll$/);
});

test('says that every change is explained only when the walkthrough is complete', () => {
  const claim = 'Every change is explained by a step.';
  show();
  click('Not covered');
  expect(text()).toContain(claim);
  for (const state of ['outlining', 'explaining', 'incomplete'] as const) {
    show({ state });
    expect(text()).not.toContain(claim);
  }
});

test('shows hidden characters in titles and details', () => {
  show({
    title: 'feature\u202E',
    details: 'Fix\u2066 it',
    steps: [ready('s1', 'Retry\u200B')],
    problem: { message: 'No branch a\u202E.', whatToDo: 'Choose b\u2066.' },
  });
  for (const shown of ['featureU+202E', 'FixU+2066 it', 'RetryU+200B', 'aU+202E.', 'bU+2066.'])
    expect(text()).toContain(shown);
  click('Next');
  expect(heading()).toBe('RetryU+200B');
});

test('shows hostile text as plain text', () => {
  const attack = '<img src=x onerror=alert(1)> `<b>` [link](https://example.com)';
  const file: FileView = {
    ...upload,
    path: attack,
    rows: [{ type: 'added', newLine: 1, content: [{ text: attack }] }],
  };
  show({
    overview: { purpose: attack, orderReason: attack },
    steps: [{ ...ready('s1', attack, { after: attack, doubleCheck: [attack] }), files: [file] }],
  });
  click('Next');
  expect(root.querySelector('img, b, a, script')).toBeNull();
  expect(root.querySelector('td.code')?.textContent).toBe(attack);
});

describe('moving between steps', () => {
  test('works with buttons and keys, in any order, and moves the focus', () => {
    show();
    expect(text()).toContain('This is a merge commit.');
    expect(button('Previous').disabled).toBe(true);
    press('ArrowRight');
    expect(heading()).toBe('First');
    expect(document.activeElement).toBe(root.querySelector('h1'));
    press('ArrowRight');
    press('ArrowRight');
    expect(heading()).toBe('Not covered');
    press('ArrowRight');
    expect(heading()).toBe('Not covered');
    press('ArrowLeft');
    expect(heading()).toBe('Second');
    click('Overview');
    expect(heading()).toBe('Overview');
    expect(
      sent.filter((message) => message.type === 'visitStep').map(({ stepId }) => stepId),
    ).toEqual(['s1', 's2', 's2']);
  });

  test('returns to the same step after the panel was hidden', () => {
    show();
    click('2. Second');
    close();
    open();
    show();
    expect(heading()).toBe('Second');
  });
});

describe('a saved walkthrough', () => {
  test('continues with the last step, unless the developer has moved since', () => {
    show({ isSaved: true, visited: ['s1', 's2'], current: 's2' });
    expect(heading()).toBe('Second');
    click('Previous');
    show({ isSaved: true, visited: ['s1', 's2'], current: 's2' });
    expect(heading()).toBe('First');
  });

  test('says what is saved, and can be deleted', () => {
    show();
    expect(text()).not.toContain('Saved on this computer');
    receive({ type: 'stateChanged', state: 'complete', visited: [], uncovered: [], isSaved: true });
    expect(text()).toContain('contains the explanations and the code of the files you included');
    click('Delete this walkthrough');
    expect(sent.at(-1)).toEqual({ type: 'deleteWalkthrough' });
  });

  test('offers a new walkthrough when it is out of date, but not while it is being created', () => {
    const outdated = { walkthrough: true, steps: ['s1'] };
    show({ outdated, state: 'explaining' });
    expect(text()).not.toContain('Create a new walkthrough');
    show({ outdated });
    click('Create a new walkthrough');
    expect(sent.at(-1)).toEqual({ type: 'createNew' });
  });
});
