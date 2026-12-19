import { PostgreSqlContainer } from '@testcontainers/postgresql';
import type { TestProject } from 'vitest/node';
import { POSTGRES_IMAGE } from './postgres-image.js';

/**
 * Один контейнер PostgreSQL 18 на весь прогон проверок пакета.
 * Каждый файл проверок создаёт в нём свою БД через `createTestDatabase()`.
 */
export default async function setup(project: TestProject) {
  const container = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
  project.provide('postgresUrl', container.getConnectionUri());
  return async () => {
    await container.stop();
  };
}
