import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', '.tools/**', 'artifacts/**', 'apps/frontend/android/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { rules: { '@typescript-eslint/no-unused-vars': ['error', { varsIgnorePattern: '^_', argsIgnorePattern: '^_' }] } },
  { files: ['**/*.{js,mjs}'], languageOptions: { globals: Object.fromEntries(
      ['process', 'console', 'setTimeout', 'fetch', 'performance', 'crypto', 'window', 'document', 'sessionStorage'].map((g) => [g, 'readonly']),
    ) } },
);
