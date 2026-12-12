const tseslint = require('typescript-eslint');

module.exports = tseslint.config(
  { ignores: ['server/**', 'client/**', 'node_modules/**', 'dev/test-instance/**'] },
  ...tseslint.configs.recommended,
  { files: ['eslint.config.js'], rules: { '@typescript-eslint/no-require-imports': 'off' } },
  { files: ['**/*.mjs'], languageOptions: { globals: { process: 'readonly', console: 'readonly' } } },
);
