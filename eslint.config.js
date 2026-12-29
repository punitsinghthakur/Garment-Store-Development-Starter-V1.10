import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', '.tools/**', 'artifacts/**', 'apps/frontend/android/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { files: ['**/*.{js,mjs}'], languageOptions: { globals: Object.fromEntries(
      ['process', 'console', 'setTimeout', 'fetch', 'performance', 'crypto', 'window', 'document'].map((g) => [g, 'readonly']),
    ) } },
);
