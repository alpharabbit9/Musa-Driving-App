/**
 * Writes the OpenAPI 3.1 contract to packages/api-contract/openapi.json.
 * CI regenerates it and fails if the committed file is out of date.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateOpenApiDocument } from '../src/openapi/registry.js';

const here = dirname(fileURLToPath(import.meta.url));
const target = resolve(here, '../../../packages/api-contract/openapi.json');

mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, `${JSON.stringify(generateOpenApiDocument(), null, 2)}\n`);
console.log(`OpenAPI contract written to ${target}`);
