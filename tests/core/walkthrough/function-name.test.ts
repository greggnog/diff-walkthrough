import { expect, test } from 'vitest';
import { findFunction } from '../../../src/core/walkthrough/function-name.ts';

/** The name for the line that contains `here`. */
function nameIn(path: string, code: string): string | undefined {
  const lines = code.split('\n');
  return findFunction(
    path,
    lines,
    lines.findIndex((line) => line.includes('here')),
  )?.name;
}

test.each([
  [
    'a.cs',
    'class A\n{\n    public int B(int x)\n    {\n        if (x > 1)\n        {\n            here',
    'B',
  ],
  [
    'a.cs',
    '    public (int, int) Pair<T>(\n        T x)\n        where T : new()\n    {\n        here',
    'Pair',
  ],
  ['a.cs', '    public int B() => C(\n        here', 'B'],
  ['a.cs', 'class Loader\n{\n    public object Load(string id)\n    {\n        here', 'Load'],
  ['a.java', '  public <T> T get(String s) throws E {\n    here', 'get'],
  ['a.go', 'func (e *Engine) Run() {\n\te.f = func() any {\n\t\there', 'Run'],
  ['a.rs', '    pub(crate) fn find<T>(\n        a: T,\n    ) -> T {\n        here', 'find'],
  ['a.py', 'class A(B):\n    async def go(\n        self,\n    ):\n        here', 'go'],
  ['a.rb', '  def ok?\n    a\n  rescue => e\n    here', 'ok?'],
  ['a.c', 'static struct a *make(int b)\n{\n\there', 'make'],
  ['a.ts', '  async #save(id: string): Promise<void> {\n    here', '#save'],
  ['a.ts', '  constructor(\n    a: string,\n  ) {\n    here', 'constructor'],
  ['a.tsx', 'const Row = ({ a }: Props) => {\n  a.map((b) => {\n    here', 'Row'],
  [
    'a.kt',
    'class Repo {\n    override suspend fun load(id: String): String {\n        here',
    'load',
  ],
  ['a.kt', 'inline fun <reified T> List<T>.second(): T {\n    here', 'second'],
  ['a.kts', 'fun List<Int>.second(): Int {\n    here', 'second'],
  ['a.kt', 'class Repo {\n    constructor(id: String) {\n        here', 'constructor'],
  [
    'a.swift',
    'struct Loader {\n    public func load<T>(_ id: String) throws -> T {\n        here',
    'load',
  ],
  ['a.swift', 'class Loader {\n    init(name: String) {\n        here', 'init'],
  ['a.swift', 'class Loader {\n    public required init?(coder: NSCoder) {\n        here', 'init'],
  ['a.swift', 'class Loader {\n    init<T>(_ value: T) {\n        here', 'init'],
  ['a.kt', '@Composable fun Greeting(name: String) {\n    here', 'Greeting'],
  ['a.kt', 'public @Inject fun load() {\n    here', 'load'],
  ['a.kt', 'override @Composable fun Greeting() {\n    here', 'Greeting'],
  ['a.kt', '@Suppress("fun(") fun load() {\n    here', 'load'],
  ['a.swift', '@MainActor func load() {\n    here', 'load'],
  ['a.swift', '@available(*, unavailable) init() {\n    here', 'init'],
  ['a.swift', '@available(message: "use (") func load() {\n    here', 'load'],
  ['a.php', '#[\\Override] public function load(): void {\n    here', 'load'],
  ['a.kt', "fun load() { // it's fine\n    here", 'load'],
  ['a.swift', "func load() { // it's fine\n    here", 'load'],
  ['a.kt', "@Composable fun Greeting() { // don't call directly\n    here", 'Greeting'],
  ['a.kt', '// Use """ to open\nfun load() {\n    here', 'load'],
  ['a.swift', '// Use """ to open\nfunc load() {\n    here', 'load'],
  ['a.kt', 'fun wrap() {\n    // """\n}\nfun load() {\n    here', 'load'],
  [
    'a.php',
    'class Loader {\n    public static function load(string $id): array {\n        here',
    'load',
  ],
  ['a.php', 'function &getRef(array &$items) {\n    here', 'getRef'],
])('finds the function in %s: %s', (path, code, name) => {
  expect(nameIn(path, code)).toBe(name);
});

test.each([
  [
    'a line after the end of a function',
    'a.cs',
    '    int A()\n    {\n        x;\n    }\n\n    int here;',
  ],
  ['a class', 'a.cs', 'class A(int b)\n{\n    here'],
  ['a call', 'a.ts', 'test(\n  here'],
  ['a call with a function', 'a.ts', "test('x', () => {\n  here"],
  ['the result of a call', 'a.ts', 'const a = (b).map((c) => {\n  here'],
  ['a property', 'a.ts', 'x = {\n  a: call(\n    here'],
  ['a pattern', 'a.rs', '    A::B(ref c) => {\n        here'],
  ['a declaration without a body', 'a.c', 'int a(int b);\n    here'],
  ['a comment', 'a.ts', '// function a() {\n  here'],
  ['a file that is not code', 'a.md', 'function a() {\n  here'],
  ['a Kotlin class', 'a.kt', 'data class Item(val id: Int) {\n    here'],
  ['a Kotlin fun interface', 'a.kt', 'fun interface Predicate {\n    here'],
  ['a Kotlin call', 'a.kt', 'items.forEach(\n    here'],
  ['a Swift class', 'a.swift', 'class Loader {\n    here'],
  ['a Swift guard statement', 'a.swift', 'guard check() else {\n    here'],
  ['a Swift call', 'a.swift', 'load(\n    here'],
  ['a PHP class', 'a.php', 'class Loader {\n    here'],
  ['a PHP elseif', 'a.php', 'elseif ($ready) {\n    here'],
  ['a PHP call', 'a.php', 'load(\n    here'],
  ['a Kotlin call with a lambda', 'a.kt', 'withContext(Dispatchers.IO) {\n    here'],
  ['a Swift view call', 'a.swift', 'VStack(spacing: 8) {\n    here'],
  ['a PHP closure with a use clause', 'a.php', 'array_map(function ($x) use ($y) {\n    here'],
  ['PHP declaration text in a string', 'a.php', "emit('function load() {', [\n    here"],
  [
    'PHP declaration text in an inline comment',
    'a.php',
    'doWork(); /* function load() { */\n    here',
  ],
  [
    'a Kotlin declaration in a multiline string',
    'a.kt',
    'val snippet = """\n@Composable fun Greeting(name: String) {\n    here',
  ],
  [
    'a Swift declaration in a multiline string',
    'a.swift',
    'let snippet = """\n@MainActor func load() {\n    here',
  ],
  [
    'a Swift declaration after an escaped multiline delimiter',
    'a.swift',
    'let s = """\nsay \\"""\n@MainActor func load() {\n    here',
  ],
])('finds no name for %s', (_, path, code) => {
  expect(nameIn(path, code)).toBeUndefined();
});

test('is fast for lines that are made to be slow', () => {
  const parts = ['&', '(', '<', 'a ', 'func ', '= (', '*'];
  const lines = Array.from({ length: 3000 }, (_, index) => {
    const part = parts[index % parts.length]!;
    return ' '.repeat(index) + part.repeat(480 / part.length) + '(';
  });
  const started = performance.now();
  findFunction('a.cs', [...lines, `${' '.repeat(3000)}here`], 3000);
  expect(performance.now() - started).toBeLessThan(1000);
});
