/**
 * Repo-wide ESLint config (TECHNICAL_DESIGN §3, ARCHITECTURE.md Gap B).
 *
 * Two boundary rules matter most:
 *   1. Engines may only consume each other through their public `index.ts`. Deep
 *      imports into another engine's `internal/*` are forbidden.
 *   2. Engines may NOT import each other directly at all (cross-engine integration
 *      goes through events or shared contracts, never function calls). Allow-list
 *      grows as we wire integration points.
 */

/** @type {import('eslint').Linter.Config} */
module.exports = {
  root: true,
  parser: '@typescript-eslint/parser',
  parserOptions: {
    ecmaVersion: 2023,
    sourceType: 'module'
  },
  plugins: ['@typescript-eslint', 'boundaries'],
  extends: ['eslint:recommended', 'plugin:@typescript-eslint/recommended'],
  ignorePatterns: ['dist', 'node_modules', '.next', 'coverage', '**/*.tsbuildinfo'],
  settings: {
    'boundaries/elements': [
      // Each engine module is its own boundary element.
      { type: 'engine-master', pattern: 'apps/api/src/modules/master/**' },
      { type: 'engine-admin',  pattern: 'apps/api/src/modules/admin/**'  },
      // Reserved for upcoming engines:
      { type: 'engine-pos',        pattern: 'apps/api/src/modules/pos/**' },
      { type: 'engine-inventory',  pattern: 'apps/api/src/modules/inventory/**' },
      { type: 'engine-finance',    pattern: 'apps/api/src/modules/finance/**' },
      { type: 'engine-procurement',pattern: 'apps/api/src/modules/procurement/**' },
      { type: 'engine-crm',        pattern: 'apps/api/src/modules/crm/**' },
      { type: 'engine-hr',         pattern: 'apps/api/src/modules/hr/**' },
      // Cross-cutting infrastructure inside the api binary.
      { type: 'shell-app',  pattern: ['apps/api/src/app.ts', 'apps/api/src/server.ts'] },
      { type: 'shell-lib',  pattern: 'apps/api/src/lib/**' },
      { type: 'shell-plugin', pattern: 'apps/api/src/plugins/**' },
      // Workspace packages — consumable from anywhere in the api.
      { type: 'pkg-contracts', pattern: 'packages/contracts/**' },
      { type: 'pkg-db',        pattern: 'packages/db/**' },
      { type: 'pkg-ids',       pattern: 'packages/ids/**' },
      { type: 'pkg-money',     pattern: 'packages/money/**' }
    ]
  },
  rules: {
    'boundaries/element-types': [
      'error',
      {
        default: 'disallow',
        rules: [
          // Engines can use the shell's libs, plugins, and shared packages.
          { from: ['engine-*'], allow: ['shell-lib', 'shell-plugin', 'pkg-*'] },
          // Engines may NOT import each other directly. Use events / contracts.
          // (Add explicit exceptions only with an ADR.)
          //
          // The shell glues engines together — it imports each engine's index.ts.
          { from: ['shell-app'], allow: ['engine-*', 'shell-lib', 'shell-plugin', 'pkg-*'] },
          // Shell libs are leaf nodes — they can use packages but not engines or plugins.
          { from: ['shell-lib'], allow: ['pkg-*'] },
          { from: ['shell-plugin'], allow: ['shell-lib', 'pkg-*'] },
          // Workspace packages: contracts is the lingua franca; others can use it.
          { from: ['pkg-db', 'pkg-ids', 'pkg-money'], allow: ['pkg-contracts'] }
        ]
      }
    ],
    // Block deep imports into another engine's internal/. Cross-engine code may
    // only touch the public index.ts (which we don't enforce with this rule —
    // boundaries/element-types above does — but this catches the file-path form).
    '@typescript-eslint/no-restricted-imports': [
      'error',
      {
        patterns: [
          {
            group: [
              '@/modules/*/internal/*',
              '../../modules/*/internal/*',
              '../*/internal/*'
            ],
            message: 'Use the engine\'s public index.ts only — internal/* is private.'
          }
        ]
      }
    ],
    // Pragmatic defaults; we'll tighten later.
    '@typescript-eslint/no-explicit-any': 'off',
    '@typescript-eslint/no-non-null-assertion': 'off',
    '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    'no-empty': ['error', { allowEmptyCatch: true }]
  },
  overrides: [
    {
      files: ['scripts/**', '*.cjs', '*.config.ts'],
      rules: {
        'boundaries/element-types': 'off',
        '@typescript-eslint/no-var-requires': 'off'
      }
    },
    {
      files: ['**/test/**/*.ts', '**/*.test.ts'],
      rules: {
        'boundaries/element-types': 'off' // tests are allowed cross-engine reach
      }
    }
  ]
};
