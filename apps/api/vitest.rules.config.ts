import { defineConfig } from 'vitest/config';

// Проверки ядра правил (уровень 1, ADR-0022): без БД, сети и Docker.
// Отдельный проект, чтобы не поднимать контейнер PostgreSQL из globalSetup пакета API.
export default defineConfig({
  test: {
    name: 'rules',
    include: ['test/rules/**/*.test.ts'],
    environment: 'node',
  },
});
