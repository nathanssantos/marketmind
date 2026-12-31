import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import sonarjs from 'eslint-plugin-sonarjs';
import tseslint from 'typescript-eslint';

const SOURCE = ['apps/*/src/**/*.{ts,tsx}', 'packages/*/src/**/*.{ts,tsx}'];
const TESTS = [
  '**/*.{test,spec}.{ts,tsx}',
  '**/__tests__/**/*.{ts,tsx}',
  'apps/electron/src/tests/**/*.{ts,tsx}',
  'apps/electron/e2e/**/*.{ts,tsx}',
];
const TOOLING = ['apps/backend/scripts/**', 'apps/backend/src/cli/**', 'scripts/**', 'packages/*/scripts/**'];
const RENDERER = ['apps/electron/src/renderer/**/*.{ts,tsx}', 'packages/ui/src/**/*.{ts,tsx}'];

const COGNITIVE_COMPLEXITY_LIMIT = 15;
const NESTING_LIMIT = 4;
const FILE_LINE_LIMIT = 500;

const UNUSED_WITH_UNDERSCORE = {
  argsIgnorePattern: '^_',
  varsIgnorePattern: '^_',
  caughtErrorsIgnorePattern: '^_',
  destructuredArrayIgnorePattern: '^_',
};

const layer = (files, group, message) => ({
  files,
  ignores: TESTS,
  rules: { 'no-restricted-imports': ['error', { patterns: [{ group, message }] }] },
});

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/dist-*/**',
      '**/build/**',
      '**/node_modules/**',
      '**/coverage/**',
      '**/release/**',
      '**/public/**',
      '**/playwright-report/**',
      '**/test-results/**',
      '**/*.d.ts',
      '.claude/**',
    ],
  },
  { linterOptions: { reportUnusedDisableDirectives: 'error' } },
  js.configs.recommended,
  sonarjs.configs.recommended,
  {
    files: ['**/*.{js,mjs,cjs,ts,tsx}'],
    languageOptions: { globals: { ...globals.node, ...globals.es2021 } },
    rules: {
      'prefer-const': 'error',
      'no-var': 'error',
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      curly: ['error', 'multi-line'],
      'prefer-arrow-callback': 'error',
      'prefer-template': 'error',
      'max-depth': ['error', NESTING_LIMIT],
      'no-unused-vars': ['error', UNUSED_WITH_UNDERSCORE],
      'sonarjs/cognitive-complexity': ['error', COGNITIVE_COMPLEXITY_LIMIT],
      'sonarjs/deprecation': 'off',
      'sonarjs/prefer-regexp-exec': 'off',
      'sonarjs/no-unused-vars': 'off',
      'sonarjs/void-use': 'off',
      'sonarjs/todo-tag': 'off',
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [tseslint.configs.recommended],
    rules: {
      'no-undef': 'off',
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': ['error', UNUSED_WITH_UNDERSCORE],
      '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports' }],
    },
  },
  {
    files: SOURCE,
    ignores: TESTS,
    extends: [tseslint.configs.strictTypeChecked, tseslint.configs.stylisticTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      'max-lines': ['error', { max: FILE_LINE_LIMIT, skipBlankLines: true, skipComments: true }],
      '@typescript-eslint/no-unused-vars': ['error', UNUSED_WITH_UNDERSCORE],
      '@typescript-eslint/no-confusing-void-expression': ['error', { ignoreArrowShorthand: true }],
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      '@typescript-eslint/dot-notation': ['error', { allowIndexSignaturePropertyAccess: true }],
      '@typescript-eslint/switch-exhaustiveness-check': [
        'error',
        { considerDefaultExhaustiveForUnions: true },
      ],
      '@typescript-eslint/explicit-module-boundary-types': 'error',
    },
  },
  {
    files: ['**/*.tsx'],
    rules: { '@typescript-eslint/explicit-module-boundary-types': 'off' },
  },
  {
    files: RENDERER,
    ignores: TESTS,
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      'react-refresh/only-export-components': ['error', { allowConstantExport: true }],
    },
  },
  {
    files: TESTS,
    rules: {
      'max-lines': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/consistent-type-imports': 'off',
    },
  },
  {
    files: TOOLING,
    rules: {
      'max-lines': 'off',
      'sonarjs/cognitive-complexity': 'off',
    },
  },
);
