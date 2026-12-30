import { globSync, rmSync } from 'node:fs';
import { build } from 'esbuild';

rmSync('dist', { recursive: true, force: true });

/** @type {import('esbuild').BuildOptions} */
const shared = { bundle: true, sourcemap: true, logLevel: 'info' };

/** @type {import('esbuild').BuildOptions} */
const node = {
  ...shared,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  external: ['vscode'],
  // Lets bundled CommonJS packages load Node.js modules from an ES module.
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
};

const builds = [
  // The agent and the syntax colors are large, so they are separate files that load when first used.
  build({
    ...node,
    entryPoints: ['src/extension/extension.ts'],
    outdir: 'dist',
    splitting: true,
    chunkNames: 'chunks/[name]-[hash]',
    minify: true,
  }),
  build({
    ...shared,
    entryPoints: ['src/panel/main.tsx'],
    outfile: 'dist/panel.js',
    platform: 'browser',
    target: 'es2023',
    format: 'esm',
    jsx: 'automatic',
    jsxImportSource: 'preact',
  }),
];

if (process.argv.includes('--tests')) {
  builds.push(
    build({ ...node, entryPoints: globSync('tests/extension/**/*.test.ts'), outdir: 'dist/test' }),
  );
}

await Promise.all(builds);
