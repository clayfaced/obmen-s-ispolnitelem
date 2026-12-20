import { defineConfig } from 'vitest/config';

// `npm test` из корня запускает Vitest во всех пакетах: у каждого пакета свой vitest.config.ts.
// Ядро правил API — отдельный проект `rules`: его проверки идут без Docker.
export default defineConfig({
  test: {
    projects: ['packages/*', 'apps/*', 'apps/api/vitest.rules.config.ts'],
    passWithNoTests: true,
  },
});
