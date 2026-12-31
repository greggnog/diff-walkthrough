import type { Highlighter } from 'shiki';
import type { CodePiece } from './messages.ts';

// Coloring blocks everything else in the extension, so files that would take long are shown without it.
const MAX_LINES = 5000;
const MAX_CHARACTERS = 300_000;
/** Longer lines are usually generated. Only the line itself is left without colors. */
const MAX_LINE_LENGTH = 1000;
const LIGHT = 'light-plus';
const DARK = 'dark-plus';

/** File endings and names that Shiki does not already know as the name of a language. */
const OTHER_NAMES: Record<string, string> = {
  h: 'c',
  cc: 'cpp',
  cxx: 'cpp',
  hh: 'cpp',
  hpp: 'cpp',
  htm: 'html',
  csproj: 'xml',
  props: 'xml',
  targets: 'xml',
  svg: 'xml',
  xaml: 'xml',
  axaml: 'xml',
  resx: 'xml',
  nuspec: 'xml',
  slnx: 'xml',
  vbproj: 'xml',
  fsproj: 'xml',
  cshtml: 'razor',
  csx: 'csharp',
  fsx: 'fsharp',
  fsi: 'fsharp',
  psm1: 'powershell',
  psd1: 'powershell',
  pyi: 'python',
  bash: 'bash',
  dockerfile: 'docker',
  makefile: 'make',
  gradle: 'groovy',
  jenkinsfile: 'groovy',
  rake: 'ruby',
  rakefile: 'ruby',
  gemfile: 'ruby',
  ex: 'elixir',
  exs: 'elixir',
};

let highlighter: Promise<Highlighter> | undefined;

/** Colors the lines of one file. Returns undefined when the language is unknown or the file is too long. */
export async function colorLines(
  path: string,
  lines: string[],
): Promise<CodePiece[][] | undefined> {
  if (lines.length === 0 || lines.length > MAX_LINES) return undefined;
  if (lines.reduce((total, line) => total + line.length, 0) > MAX_CHARACTERS) return undefined;
  const shiki = await import('shiki');
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  const ending = name.slice(name.lastIndexOf('.') + 1);
  const candidates = [OTHER_NAMES[name], OTHER_NAMES[ending], ending];
  const language = candidates.find(
    (candidate): candidate is keyof typeof shiki.bundledLanguages =>
      candidate !== undefined && Object.hasOwn(shiki.bundledLanguages, candidate),
  );
  if (!language) return undefined;

  highlighter ??= shiki.createHighlighter({ themes: [LIGHT, DARK], langs: [] });
  const loaded = await highlighter;
  await loaded.loadLanguage(language);
  const tokens = loaded.codeToTokensWithThemes(lines.join('\n'), {
    lang: language,
    themes: { light: LIGHT, dark: DARK },
    tokenizeMaxLineLength: MAX_LINE_LENGTH,
  });
  return tokens.map((line) =>
    line.map(({ content, variants }): CodePiece => ({
      text: content,
      ...color('light', variants['light']?.color),
      ...color('dark', variants['dark']?.color),
    })),
  );
}

function color(theme: 'light' | 'dark', value?: string): Partial<CodePiece> {
  return value !== undefined && /^#[0-9a-f]{3,8}$/i.test(value) ? { [theme]: value } : {};
}
