import { defineConfig } from 'vitest/config';

// `npm test` из корня запускает Vitest во всех пакетах: у каждого пакета свой vitest.config.ts.
export default defineConfig({
  test: {
    projects: ['packages/*', 'apps/*'],
    passWithNoTests: true,
  },
});
