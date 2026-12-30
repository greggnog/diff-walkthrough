import { defineConfig } from '@vscode/test-cli';
import { createSampleRepo } from './scripts/fixture.ts';

export default defineConfig({
  files: 'dist/test/**/*.test.js',
  // Untrusted folders disable the extension, and the test window has no one to answer the question.
  launchArgs: ['--disable-workspace-trust'],
  workspaceFolder: createSampleRepo(),
  mocha: { timeout: 30_000 },
});
