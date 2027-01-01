/**
 * Finds the function that a line is in, by looking at the less indented lines above it. Git can name functions too,
 * but it takes the nearest one above, which is often a different function that has already ended.
 *
 * This is a hint, so it must rather find nothing than a wrong name. It covers only languages it was tried with.
 */
const LANGUAGES = /\.(?:cs|java|go|rs|py|rb|c|h|[cm]?[jt]sx?|kts?|swift|php)$/i;

const MAX_LINE_LENGTH = 500;
const TAB = '    ';

const NAME = '[\\p{L}\\p{N}_$]+';
/** `def name`, `func (receiver) name(`, `fn name<T>(`, or `function name(`. */
const KEYWORD_FUNCTION = new RegExp(
  `^[\\w\\s()]*?\\b(?:def\\s+(?:self\\.)?(${NAME}[?!]?)|(?:fn|func|function)\\b\\s*[*&]?\\s*(?:\\([^()]*\\)\\s*)?(${NAME})\\s*[(<[])`,
  'u',
);
const KOTLIN_FUN = /^(?:[\w]+\s+)*fun\b/;
const VARIABLE = new RegExp(`^(?:export\\s+)?(?:const|let|var)\\s+(${NAME})[^=]*=\\s*`, 'u');
const LAST_NAME = new RegExp(`#?${NAME}$`, 'u');

const words = (list: string) => new Set(list.split(' '));
/** These start a statement, so what follows is not a declaration. */
const STATEMENTS = words(
  'if for foreach while switch catch return else elseif do with await throw new typeof case super using lock fixed yield ' +
    'try when elif except match loop unless until guard and or not in go defer select assert sizeof base this self goto',
);
const MODIFIERS = words(
  'public private protected internal static readonly partial override virtual async',
);
const CONTAINERS = words('class struct record interface enum protocol actor trait object');

/** Returns the position of the line where the function starts, and its name. */
export function findFunction(
  path: string,
  lines: readonly string[],
  position: number,
): { name: string; position: number } | undefined {
  if (!LANGUAGES.test(path)) return undefined;
  let indent = indentOf(lines[position] ?? '');
  for (let index = position - 1; index >= 0 && indent > 0; index--) {
    const line = lines[index]!;
    const code = line.trim();
    if (code === '' || isComment(code)) continue;
    const own = indentOf(line);
    if (own >= indent) continue;
    const name = declaredName(code);
    if (name !== undefined) return { name, position: index };
    // These belong to a line above that has the same indentation.
    indent = /^(?:[{}):]|(?:where|else|rescue|ensure)\b)/.test(code) ? own + 1 : own;
  }
  return undefined;
}

function indentOf(line: string): number {
  const spaces = line.replaceAll('\t', TAB);
  return spaces.length - spaces.trimStart().length;
}

const isComment = (code: string) =>
  /^(?:\/\/|\/\*|\*|"""|#(?!\w+\())/.test(code) || code.length > MAX_LINE_LENGTH;

function declaredName(code: string): string | undefined {
  if (STATEMENTS.has(/^\w+/.exec(code)?.[0] ?? '')) return undefined;
  const keyword = KEYWORD_FUNCTION.exec(code);
  if (keyword) return keyword[1] ?? keyword[2];
  const kotlin = kotlinFunctionName(code);
  if (kotlin !== undefined) return kotlin;
  const variable = VARIABLE.exec(code);
  if (variable) return isArrowFunction(code.slice(variable[0].length)) ? variable[1] : undefined;
  // A call or a declaration without a body.
  if (code.endsWith(';') && !code.includes('=>')) return undefined;

  for (let open = code.indexOf('('); open >= 0;) {
    const close = closingParenthesis(code, open);
    const head = withoutTypeParameters(code.slice(0, open).trimEnd());
    const name = LAST_NAME.exec(head)?.[0];
    if (name === undefined) return undefined;
    if (MODIFIERS.has(name) && close !== undefined) {
      // The parentheses are a tuple type, as in `public (int, int) Name(`.
      open = code.indexOf('(', close);
      continue;
    }
    if (STATEMENTS.has(name.replace('#', ''))) return undefined;
    const before = head.slice(0, -name.length);
    if (before === '') {
      const after = close === undefined ? '' : code.slice(close + 1);
      const isMethod = /^\s*[:{]/.test(after) && code.endsWith('{');
      return isMethod || name === 'constructor' ? name : undefined;
    }
    return isTypeOrModifiers(before) ? name : undefined;
  }
  return undefined;
}

/** `(a, b) => ...`, `async (a) => ...`, or `a => ...`, but not `(a).map((b) => ...)`. */
function isArrowFunction(value: string): boolean {
  const code = value.replace(/^async\b\s*/, '');
  if (!code.startsWith('(')) return new RegExp(`^${NAME}\\s*=>`, 'u').test(code);
  const close = closingParenthesis(code, 0);
  return close !== undefined && /^\s*(?::[^=]*)?=>/.test(code.slice(close + 1));
}

function isTypeOrModifiers(before: string): boolean {
  if (!/^[\p{L}_$][^="'`;|+/%!{}]*[\s*&>]$/u.test(before)) return false;
  if (/&&|:\s|\s[<>]\s/.test(before)) return false;
  return !CONTAINERS.has(/(\w+)\s+$/.exec(before)?.[1] ?? '');
}

/** Removes `<T>` from the end of `Name<T>`. */
function withoutTypeParameters(head: string): string {
  if (!head.endsWith('>')) return head;
  let depth = 0;
  for (let index = head.length - 1; index >= 0; index--) {
    if (head[index] === '>') depth++;
    if (head[index] === '<' && --depth === 0) return head.slice(0, index);
  }
  return head;
}

function closingParenthesis(code: string, open: number): number | undefined {
  let depth = 0;
  for (let index = open; index < code.length; index++) {
    if (code[index] === '(') depth++;
    if (code[index] === ')' && --depth === 0) return index;
  }
  return undefined;
}

/** Matches Kotlin `fun name(`, `fun <T> name(`, and extension `fun List<Int>.second(`. */
function kotlinFunctionName(code: string): string | undefined {
  const match = KOTLIN_FUN.exec(code);
  if (!match) return undefined;
  let rest = code.slice(match[0].length).trimStart();
  if (rest.startsWith('<')) {
    let depth = 0;
    let end = -1;
    for (let index = 0; index < rest.length; index++) {
      if (rest[index] === '<') depth++;
      else if (rest[index] === '>' && --depth === 0) {
        end = index;
        break;
      }
    }
    if (end < 0) return undefined;
    rest = rest.slice(end + 1).trimStart();
  }
  const open = rest.indexOf('(');
  if (open <= 0) return undefined;
  const head = rest.slice(0, open).trimEnd();
  if (/[=;{}()]/.test(head)) return undefined;
  const dot = head.lastIndexOf('.');
  const candidate = dot >= 0 ? head.slice(dot + 1).trim() : head;
  if (!new RegExp(`^${NAME}$`, 'u').test(candidate)) return undefined;
  if (STATEMENTS.has(candidate) || CONTAINERS.has(candidate)) return undefined;
  return candidate;
}
