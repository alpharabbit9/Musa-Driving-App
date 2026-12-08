import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

// Load test settings unless CI already provided real environment variables.
const envFile = resolve(import.meta.dirname, '../../.env.test');
if (!process.env['CI'] && existsSync(envFile)) {
  process.loadEnvFile(envFile);
}
