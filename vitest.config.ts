import { defineConfig } from 'vitest/config';

// Tests in tests/extension run inside VS Code, through `npm run test:vscode`.
export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: [
      {
        test: {
          name: 'node',
          environment: 'node',
          // Many of these tests run real Git commands, which can take several times longer on GitHub's
          // Windows machines. The limit is there to stop a test that hangs, not to measure speed.
          testTimeout: 30_000,
          include: [
            'tests/core/**/*.test.ts',
            'tests/agents/**/*.test.ts',
            'tests/github/**/*.test.ts',
            'tests/review/**/*.test.ts',
          ],
        },
      },
      {
        test: {
          name: 'panel',
          environment: 'happy-dom',
          include: ['tests/panel/**/*.test.tsx'],
        },
      },
    ],
  },
});
