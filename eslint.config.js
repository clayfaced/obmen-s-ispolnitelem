// @ts-check
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// Один линтер на все пакеты. Форматирование — за Prettier, поэтому его правила здесь выключены.
export default defineConfig(
  globalIgnores([
    '**/node_modules/',
    '**/dist/',
    '**/coverage/',
    '**/schema.generated.ts',
    'e2e/test-results/',
    'e2e/playwright-report/',
  ]),
  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ['*.js', '*.ts'] },
        tsconfigRootDir: import.meta.dirname,
      },
      globals: globals.node,
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    // NestJS берёт классы зависимостей из метаданных параметров конструктора:
    // такой импорт нельзя превращать в `import type`.
    files: ['apps/api/src/**/*.ts', 'apps/emulator/src/**/*.ts'],
    rules: { '@typescript-eslint/consistent-type-imports': 'off' },
  },
  {
    // Приложение и эмулятор не делят код (ADR-0018, ADR-0019): эмулятор нужен приложению только
    // в проверках. Граница пакетов держится правилом, а не соглашением.
    files: ['apps/api/src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@obmen/emulator', '@obmen/emulator/*'],
              message: 'Код приложения не импортирует эмулятор: он нужен только проверкам.',
            },
          ],
        },
      ],
    },
  },
  {
    // Сквозные проверки — клиент приложения: из контрактов они берут только типы (ADR-0025).
    files: ['e2e/**/*.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@obmen/contracts', '@obmen/contracts/*'],
              allowTypeImports: true,
              message: 'Сквозные проверки берут из контрактов только типы (ADR-0025).',
            },
          ],
        },
      ],
    },
  },
  {
    // Миграции работают с `Kysely<any>`: схема на момент миграции не совпадает со сгенерированными типами.
    files: ['**/db/migrations/*.ts'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat['recommended-latest']],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['**/*.js'],
    extends: [tseslint.configs.disableTypeChecked],
  },
  {
    // Сценарии k6 выполняет его собственная среда, а не Node: свои глобальные имена.
    files: ['load/**/*.js'],
    languageOptions: {
      globals: { __ENV: 'readonly', __VU: 'readonly', __ITER: 'readonly', open: 'readonly' },
    },
  },
  prettier,
);
