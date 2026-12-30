import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores(['dist/', 'coverage/', '.vscode-test/', '.claude/', '.specify/']),
  js.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}', 'tests/**/*.{ts,tsx}', 'scripts/**/*.ts'],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: { parserOptions: { projectService: true } },
  },
  {
    files: ['vitest.config.ts'],
    extends: [tseslint.configs.recommended],
  },
  {
    files: ['src/core/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [{ name: 'vscode', message: 'The core must work without an editor.' }],
          patterns: [
            {
              group: [
                '**/agents/**',
                '**/github/**',
                '**/extension/**',
                '**/panel/**',
                '@anthropic-ai/*',
              ],
              message: 'The core must not depend on a specific agent, host, or editor.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/github/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [{ name: 'vscode', message: 'GitHub code must work without an editor.' }],
          patterns: [
            {
              group: ['**/agents/**', '**/extension/**', '**/panel/**', '@anthropic-ai/*'],
              message: 'GitHub code must not depend on an agent or editor.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['*.mjs', 'scripts/*.mjs'],
    languageOptions: { globals: { process: 'readonly' } },
  },
);
