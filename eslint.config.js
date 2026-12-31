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
const PARAMETER_LIMIT = 5;
const FILE_LINE_LIMIT = 500;

const SELF_EXPLANATORY_NUMBERS = [-1, 0, 1, 2, 3, 4, 10, 100, 1000, 0.5];
const DATA_TABLES = [
  '**/constants/**',
  '**/constants.ts',
  '**/seed/**',
  'apps/backend/src/db/schema/**',
  'apps/electron/src/renderer/components/Chart/liquidityLUTs.ts',
  'apps/electron/src/renderer/utils/canvas/canvasIcons.ts',
  'packages/fibonacci/src/levels.ts',
  'packages/types/src/{intervals,trading-config,trading-constants}.ts',
  'packages/mcp-screenshot/src/fixtures.ts',
  'packages/tokens/src/**',
  'packages/trading-core/src/indicators/{catalog,defaults}.ts',
];

const UNUSED_WITH_UNDERSCORE = {
  argsIgnorePattern: '^_',
  varsIgnorePattern: '^_',
  caughtErrorsIgnorePattern: '^_',
  destructuredArrayIgnorePattern: '^_',
};

const layer = (files, regex, message) => ({
  files,
  ignores: TESTS,
  rules: {
    '@typescript-eslint/no-restricted-imports': ['error', { patterns: [{ regex, message }] }],
  },
});

const OWN_COMPONENTS_MESSAGE = 'Only layout comes from Chakra. Every other component comes from @renderer/components/ui.';
const CHAKRA_BUILDING_BLOCKS = [
  'Box', 'ChakraProvider', 'Flex', 'Grid', 'GridItem', 'Group', 'Heading', 'HStack', 'Portal', 'SimpleGrid', 'Spinner', 'Stack', 'Text',
  'Toaster', 'useToken', 'VStack',
];

const FIXED_TEXT_MESSAGE = 'Text shown to the user comes from the translations.';
const TEXT_ATTRIBUTES = '/^(label|title|placeholder|aria-label|alt|description|helper|submitLabel|tooltip)$/';
const FIXED_TEXTS = [
  'JSXText[value=/[A-Z][a-z]{2,}/]',
  `JSXAttribute[name.name=${TEXT_ATTRIBUTES}] > Literal[value=/^[A-Z][a-z]{2,}/]`,
  `JSXAttribute[name.name=${TEXT_ATTRIBUTES}] > JSXExpressionContainer > ConditionalExpression > Literal[value=/^[A-Z][a-z]{2,}/]`,
  'JSXElement > JSXExpressionContainer > ConditionalExpression > Literal[value=/^[A-Z][a-z]{2,}/]',
  'JSXElement > JSXExpressionContainer > LogicalExpression > Literal[value=/^[A-Z][a-z]{2,}/]',
].map((selector) => ({ selector, message: FIXED_TEXT_MESSAGE }));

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
      'max-params': ['error', PARAMETER_LIMIT],
      'no-unused-vars': ['error', UNUSED_WITH_UNDERSCORE],
      'sonarjs/cognitive-complexity': ['error', COGNITIVE_COMPLEXITY_LIMIT],
      'sonarjs/deprecation': 'off',
      'sonarjs/prefer-regexp-exec': 'off',
      'sonarjs/no-unused-vars': 'off',
      'sonarjs/void-use': 'off',
      'sonarjs/function-return-type': 'off',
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
      '@typescript-eslint/no-magic-numbers': [
        'error',
        {
          ignore: SELF_EXPLANATORY_NUMBERS,
          ignoreArrayIndexes: true,
          ignoreDefaultValues: true,
          ignoreClassFieldInitialValues: true,
          ignoreEnums: true,
          ignoreNumericLiteralTypes: true,
          ignoreReadonlyClassProperties: true,
          ignoreTypeIndexes: true,
          enforceConst: true,
        },
      ],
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
      'react-hooks/config': 'error',
      'react-hooks/error-boundaries': 'error',
      'react-hooks/globals': 'error',
      'react-hooks/immutability': 'error',
      'react-hooks/incompatible-library': 'error',
      'react-hooks/preserve-manual-memoization': 'error',
      'react-hooks/purity': 'error',
      'react-hooks/refs': 'error',
      'react-hooks/set-state-in-effect': 'error',
      'react-hooks/set-state-in-render': 'error',
      'react-hooks/static-components': 'error',
      'react-hooks/unsupported-syntax': 'error',
      'react-hooks/use-memo': 'error',
      'react-refresh/only-export-components': ['error', { allowConstantExport: true }],
      'no-restricted-syntax': ['error', ...FIXED_TEXTS],
    },
  },
  {
    files: RENDERER,
    ignores: [...TESTS, 'apps/electron/src/renderer/components/ui/**'],
    rules: {
      '@typescript-eslint/no-restricted-imports': ['error', {
        paths: [{ name: '@chakra-ui/react', allowImportNames: CHAKRA_BUILDING_BLOCKS, allowTypeImports: true, message: OWN_COMPONENTS_MESSAGE }],
        patterns: [{ regex: '^@chakra-ui/react/', message: OWN_COMPONENTS_MESSAGE }],
      }],
    },
  },
  { files: DATA_TABLES, rules: { '@typescript-eslint/no-magic-numbers': 'off', 'max-lines': 'off' } },
  layer(
    ['packages/*/src/**/*.{ts,tsx}'],
    '(^|/)apps/',
    'A shared package never depends on an app.',
  ),
  layer(
    ['apps/backend/src/{services,exchange,db,lib,utils}/**/*.ts'],
    '(^|/)(routers|trpc)(/|$)',
    'Routers call services, never the other way around.',
  ),
  layer(
    ['apps/backend/src/utils/**/*.ts'],
    '(^|/)(services|routers|trpc|exchange)(/|$)',
    'A utility is pure: it receives what it needs instead of reaching for a service.',
  ),
  layer(
    ['apps/electron/src/renderer/{utils,lib,constants,store,services}/**/*.{ts,tsx}'],
    '(^|/)(components|pages)(/|$)',
    'Components build on this layer, never the other way around.',
  ),
  layer(
    ['apps/electron/src/shared/**/*.ts'],
    '(^|/)(renderer|main)(/|$)',
    'Shared code depends on neither process.',
  ),
  {
    files: TESTS,
    rules: {
      'max-lines': 'off',
      'max-params': 'off',
      'sonarjs/no-floating-point-equality': 'off',
      'sonarjs/no-hardcoded-ip': 'off',
      'sonarjs/no-hardcoded-passwords': 'off',
      'sonarjs/no-clear-text-protocols': 'off',
      'sonarjs/pseudo-random': 'off',
      'sonarjs/no-invariant-returns': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/consistent-type-imports': 'off',
    },
  },
  {
    files: TOOLING,
    rules: {
      'max-lines': 'off',
      '@typescript-eslint/no-magic-numbers': 'off',
      'sonarjs/cognitive-complexity': 'off',
      'sonarjs/no-os-command-from-path': 'off',
    },
  },
  {
    files: ['apps/backend/src/__tests__/integration/**'],
    rules: { 'sonarjs/assertions-in-tests': 'off' },
  },
  {
    files: ['apps/electron/e2e/perf/**', 'apps/electron/e2e/realistic-pan.spec.ts'],
    rules: { 'sonarjs/no-fixed-wait-in-tests': 'off' },
  },
  {
    files: ['apps/backend/src/db/schema/**'],
    rules: { '@typescript-eslint/explicit-module-boundary-types': 'off' },
  },
  { files: ['scripts/visual/**'], languageOptions: { globals: globals.browser } },
);
