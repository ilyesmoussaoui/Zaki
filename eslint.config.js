import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

const noFloatMoney = [
  {
    selector: "CallExpression[callee.name='parseFloat']",
    message: 'Money and quantities are Decimal. Never parse them as a float.',
  },
  {
    selector: "MemberExpression[object.name='Number'][property.name='parseFloat']",
    message: 'Money and quantities are Decimal. Never parse them as a float.',
  },
  {
    selector: "CallExpression[callee.property.name='toNumber']",
    message: 'Decimal.toNumber() loses precision. Use toFixed(4) or toString().',
  },
  {
    selector: 'CallExpression[callee.property.name=/^\\$(queryRawUnsafe|executeRawUnsafe)$/]',
    message: 'Unsafe raw SQL is forbidden. Use a tagged template inside the tenant transaction.',
  },
];

export default tseslint.config(
  { ignores: ['**/dist/**', '**/generated/**', '**/node_modules/**', '**/*.cjs', 'docs/**'] },
  ...tseslint.configs.strict,
  prettier,
  {
    rules: {
      'no-restricted-syntax': ['error', ...noFloatMoney],
      // `_name` says that a value is left out on purpose.
      '@typescript-eslint/no-unused-vars': [
        'error',
        { varsIgnorePattern: '^_', argsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
    },
  },
  {
    files: ['**/*.test.ts', '**/*.test.tsx'],
    // A missing value fails the test by itself.
    rules: { '@typescript-eslint/no-non-null-assertion': 'off' },
  },
  {
    files: ['packages/fiscal-engine/src/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...noFloatMoney,
        {
          selector: "NewExpression[callee.name='Date']",
          message: 'Pass dates in. The engine has no clock.',
        },
        {
          selector: "MemberExpression[object.name='Math']",
          message: 'Use Decimal operations, not Math.',
        },
        { selector: "Identifier[name='Number']", message: 'Use Decimal, not Number.' },
      ],
    },
  },
);
