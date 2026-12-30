import { render } from 'preact';
import { expect, test } from 'vitest';
import { VisibleText } from '../../src/panel/visible-text.tsx';

function shown(text: string): string {
  const root = document.createElement('div');
  render(<VisibleText text={text} />, root);
  return root.textContent;
}

test('shows characters that reorder or hide code', () => {
  expect(shown('if (isAdmin\u202E \u2066) {')).toBe('if (isAdminU+202E U+2066) {');
  expect(shown('user\u200BName')).toBe('userU+200BName');
  expect(shown('a\u200Db')).toBe('aU+200Db');
  expect(shown('const \u3164 = 1;')).toBe('const U+3164 = 1;');
  expect(shown('hi\u{E0041}')).toBe('hiU+E0041');
  expect(shown('safe\rhidden')).toBe('safeU+000Dhidden');
  // Colored code is shown in pieces, so the end of a piece is not the end of the line.
  expect(shown('safe\r')).toBe('safeU+000D');
});

test('leaves ordinary text alone', () => {
  for (const text of [
    '\tconst a = 1;',
    'one\r\ntwo',
    'שלום, naïve, 日本語',
    '👩‍💻 👩🏽‍💻 ❤️‍🔥',
    '<b>&amp;</b>',
    '',
  ])
    expect(shown(text)).toBe(text);
});
