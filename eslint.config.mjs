// @ts-check
import js from '@eslint/js';
import nextVitals from 'eslint-config-next/core-web-vitals';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const webFiles = ['apps/web/**/*.{ts,tsx,js,jsx,mjs}'];

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/.next/**',
      '**/dist/**',
      '**/coverage/**',
      '**/next-env.d.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.node },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  // Next.js rules apply to the web app only.
  ...nextVitals.map((config) => ({
    ...config,
    files: webFiles,
    settings: { ...config.settings, next: { rootDir: 'apps/web/' } },
  })),
  // CLAUDE.md rule 5: only packages/ai may talk to a model provider.
  {
    files: ['**/*.{ts,tsx,js,mjs}'],
    ignores: ['packages/ai/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@anthropic-ai/*', 'openai', '@google/genai'],
              message: 'Model SDKs may only be imported inside packages/ai (see CLAUDE.md rule 5).',
            },
          ],
        },
      ],
    },
  },
  // packages/core is pure domain logic: no I/O, database or framework imports.
  {
    files: ['packages/core/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '@rcms/db',
                '@rcms/ai',
                'next',
                'next/*',
                'react',
                'node:fs',
                'node:net',
                'node:http',
                'drizzle-orm',
                'drizzle-orm/*',
                'pg',
                'pg-boss',
              ],
              message:
                'packages/core must stay pure (no I/O); move this to an app or another package.',
            },
            {
              group: ['@anthropic-ai/*', 'openai', '@google/genai'],
              message: 'Model SDKs may only be imported inside packages/ai (see CLAUDE.md rule 5).',
            },
          ],
        },
      ],
    },
  },
);
