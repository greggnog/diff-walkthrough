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
