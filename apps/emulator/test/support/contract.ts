import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { expect } from 'vitest';
import { parse } from 'yaml';

/** Описание контракта, которое отдаёт эмулятор: `public/openapi.yaml`. */
export const CONTRACT_PATH = new URL('../../public/openapi.yaml', import.meta.url);

interface MediaType {
  schema: { $ref: string };
}
interface Operation {
  requestBody?: { content: Record<string, MediaType> };
  responses: Record<string, { $ref?: string; content?: Record<string, MediaType> }>;
}
interface OpenApi {
  paths: Record<string, Record<string, Operation>>;
  webhooks: Record<string, Record<string, Operation>>;
  components: { responses: Record<string, { content: Record<string, MediaType> }> };
}

const ID = 'contract';
const contract = parse(readFileSync(CONTRACT_PATH, 'utf8')) as OpenApi;
// Схемы OpenAPI 3.1 — это JSON Schema 2020-12. Форматы (`uuid`, `date-time`) проверяют сами
// проверки поведения, здесь — только форма.
const ajv = new Ajv2020({ strict: false, validateFormats: false, allErrors: true });
ajv.addSchema(contract, ID);

function validate(schema: { $ref: string }, value: unknown): string[] {
  const check = ajv.compile({ $ref: `${ID}${schema.$ref}` });
  return check(value)
    ? []
    : (check.errors ?? []).map((e) => `${e.instancePath || '/'} ${e.message ?? ''}`);
}

/**
 * Ответ соответствует описанию контракта: код ответа описан у этого пути и метода,
 * а тело проходит схему ответа.
 */
export function expectResponseInContract(
  method: 'get' | 'post',
  path: keyof OpenApi['paths'],
  response: { status: number; body: unknown },
): void {
  const operation = contract.paths[path]?.[method];
  expect(operation, `${method.toUpperCase()} ${path} нет в описании`).toBeDefined();
  let declared = operation!.responses[String(response.status)];
  expect(declared, `ответ ${response.status} не описан у ${path}`).toBeDefined();
  if (declared!.$ref) {
    declared = contract.components.responses[declared!.$ref.split('/').pop()!];
  }
  const schema = declared!.content!['application/json']!.schema;
  expect(validate(schema, response.body)).toEqual([]);
}

/** Сообщение исполнителя проходит схему вебхука `executorMessage`. */
export function expectMessageInContract(body: unknown): void {
  const operation = contract.webhooks.executorMessage!.post!;
  const schema = operation.requestBody!.content['application/json']!.schema;
  expect(validate(schema, body)).toEqual([]);
}
