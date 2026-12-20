import js from '@eslint/js'
import boundaries from 'eslint-plugin-boundaries'
import { defineConfig, globalIgnores } from 'eslint/config'
import globals from 'globals'
import tseslint from 'typescript-eslint'

// The feature folders under src/ and what each may import. A feature is imported only
// through its index.ts (its public API); files inside a feature import each other freely.
// See ARCHITECTURE.md.
const FEATURES = {
  shared: [],
  domain: ['shared'],
  config: ['shared'],
  aws: ['shared'],
  store: ['domain', 'shared'],
  probe: ['config', 'domain', 'shared'],
  secrets: ['config', 'shared'],
  notify: ['config', 'domain', 'secrets', 'shared'],
  publish: ['shared'],
  checker: ['config', 'domain', 'store', 'probe', 'publish', 'notify', 'shared'],
  api: ['config', 'domain', 'store', 'shared'],
  dev: ['config', 'domain', 'store', 'shared'],
  testing: ['config', 'domain', 'store', 'probe', 'notify', 'publish', 'secrets', 'shared'],
  main: [
    'shared',
    'domain',
    'config',
    'aws',
    'store',
    'probe',
    'secrets',
    'notify',
    'publish',
    'checker',
    'api',
    'dev',
  ],
}

const MODULE_LEVEL_STATE =
  'No module-level mutable state: pass state explicitly (see ARCHITECTURE.md, "State").'

export default defineConfig([
  globalIgnores(['node_modules', 'dist', 'coverage']),
  {
    files: ['**/*.ts'],
    extends: [
      js.configs.recommended,
      tseslint.configs.strictTypeChecked,
      tseslint.configs.stylisticTypeChecked,
    ],
    languageOptions: {
      ecmaVersion: 2024,
      globals: globals.node,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      '@typescript-eslint/consistent-type-definitions': ['error', 'type'],
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'Program > VariableDeclaration[kind!="const"], Program > ExportNamedDeclaration > VariableDeclaration[kind!="const"]',
          message: MODULE_LEVEL_STATE,
        },
        {
          selector:
            'ClassDeclaration:not([superClass.name=/Error$/]), ClassExpression:not([superClass.name=/Error$/])',
          message:
            'No classes except Error subclasses: write a type made of functions and a factory.',
        },
      ],
    },
  },
  {
    files: ['src/**/*.ts'],
    ignores: ['src/main/**'],
    rules: {
      'no-restricted-properties': [
        'error',
        {
          object: 'process',
          property: 'env',
          message: 'Only the composition roots in src/main read env vars: pass values in deps.',
        },
        {
          object: 'process',
          property: 'argv',
          message: 'Only the composition roots in src/main read flags.',
        },
      ],
    },
  },
  {
    files: ['src/**/*.ts'],
    plugins: { boundaries },
    settings: {
      'boundaries/elements': Object.keys(FEATURES).map((type) => ({
        type,
        pattern: `src/${type}`,
      })),
      'boundaries/files': [{ category: 'test', pattern: '**/*.test.ts' }],
    },
    rules: {
      'boundaries/dependencies': [
        'error',
        {
          default: 'disallow',
          policies: [
            ...Object.entries(FEATURES)
              .filter(([, allowed]) => allowed.length > 0)
              .map(([type, allowed]) => ({
                from: { element: { type } },
                allow: { to: { element: { type: allowed, fileInternalPath: 'index.ts' } } },
              })),
            {
              // Tests may use the shared fakes in src/testing.
              from: { file: { categories: 'test' } },
              allow: { to: { element: { type: 'testing', fileInternalPath: 'index.ts' } } },
            },
          ],
          message:
            'src/{{ from.element.type }} may import another feature only through its index.ts, and only the features FEATURES in eslint.config.js allows',
        },
      ],
    },
  },
  {
    files: ['**/*.test.ts', 'src/testing/**'],
    rules: {
      // Tests use non-null assertions on values they have just checked.
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
])
