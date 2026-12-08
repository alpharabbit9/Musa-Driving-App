/**
 * pnpm admin:create --phone 07700900001 --name "Alex Morgan" [--promote]
 *
 * Creates the first admin account (plan.md A1). In a deployed environment run the compiled
 * file instead: node dist/cli/admin-create.js --phone ... --name ...
 */
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { createDatabase } from '../infrastructure/database/prisma.js';
import { createLogger } from '../infrastructure/logger/logger.js';
import { normalizePhone } from '../shared/phone/phone.js';
import { CreateAdminError, createAdmin, maskPhone } from './create-admin.js';

const USAGE = `Usage: pnpm admin:create --phone <number> --name "<full name>" [--promote]

  --phone    UK number (07… or +44…) or any number with its country code
  --name     The admin's full name
  --promote  Make an existing ACTIVE account an admin instead of refusing`;

// Only what this command needs, so it runs with a minimal environment.
const cliEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
});

async function main(): Promise<number> {
  let args;
  try {
    args = parseArgs({
      options: {
        phone: { type: 'string' },
        name: { type: 'string' },
        promote: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
      strict: true,
    }).values;
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    console.error(USAGE);
    return 2;
  }
  if (args.help || !args.phone || !args.name) {
    console.error(USAGE);
    return args.help ? 0 : 2;
  }

  const env = cliEnvSchema.safeParse(process.env);
  if (!env.success) {
    console.error('DATABASE_URL must be set to a PostgreSQL connection string.');
    return 1;
  }

  const logger = createLogger(
    { LOG_LEVEL: 'warn', LOG_PRETTY: false, SERVICE_NAME: 'musa-cli', NODE_ENV: env.data.NODE_ENV },
    { process: 'cli' },
  );
  const db = createDatabase(env.data.DATABASE_URL);
  try {
    const allowFictionalPhone = env.data.NODE_ENV !== 'production';
    const result = await createAdmin(
      { db, logger },
      { phone: args.phone, name: args.name, promote: args.promote, allowFictionalPhone },
    );
    const parsed = normalizePhone(args.phone, { allowFictional: allowFictionalPhone });
    const who = parsed.ok ? maskPhone(parsed.e164) : 'the account';
    const messages = {
      created: `Admin created for ${who}. They sign in with this number to finish setup.`,
      promoted: `${who} is now an admin.`,
      already_admin: `${who} is already an admin. Nothing changed.`,
    };
    console.log(`${messages[result.outcome]} (user id ${result.userId})`);
    return 0;
  } catch (err) {
    if (err instanceof CreateAdminError) {
      console.error(err.message);
      return 1;
    }
    console.error('Could not create the admin:', err instanceof Error ? err.message : err);
    return 1;
  } finally {
    await db.$disconnect();
  }
}

process.exitCode = await main();
