/** Files left out by default. The `diffWalkthrough.generatedFiles` setting replaces this list. */
export const DEFAULT_GENERATED_FILES = [
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lock',
  'Cargo.lock',
  'Gemfile.lock',
  'composer.lock',
  'poetry.lock',
  'uv.lock',
  'Pipfile.lock',
  'packages.lock.json',
  'go.sum',
  'deno.lock',
  'flake.lock',
  'mix.lock',
  'pubspec.lock',
  'Podfile.lock',
  'gradle.lockfile',
  'Package.resolved',
  '.terraform.lock.hcl',
  'pdm.lock',
  'pixi.lock',
  '*.g.cs',
  '*.g.i.cs',
  '*.Designer.cs',
  '*.pb.go',
  '*.pb.cc',
  '*.pb.h',
  '*_pb2.py',
  '*_pb2_grpc.py',
  '*_pb2.pyi',
  '*.g.dart',
  '*.freezed.dart',
  'dist/**',
  '*.min.*',
  '*.map',
  '*.snap',
];

/**
 * Tests a path against patterns with `*`, `**`, and `?`. As in .gitignore, a pattern without a slash
 * matches a file name in any folder, and one with a slash starts at the repository root.
 */
export function matchesAny(path: string, patterns: string[]): boolean {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return patterns.some((pattern) => toRegExp(pattern).test(pattern.includes('/') ? path : name));
}

function toRegExp(pattern: string): RegExp {
  const source = pattern
    .split(/(\*\*\/|\*\*|\*|\?)/)
    .map((part) => {
      if (part === '**/') return '(?:.*/)?';
      if (part === '**') return '.*';
      if (part === '*') return '[^/]*';
      if (part === '?') return '[^/]';
      return part.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
    })
    .join('');
  return new RegExp(`^${source}$`);
}
