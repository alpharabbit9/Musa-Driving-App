import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/max';

/**
 * Phone numbers are the sign-in identifier and are stored in E.164 (DATABASE_DESIGN §3).
 * UK (+44) is the default region for numbers typed without a country code (plan.md A5); any
 * other country is allowed with its +code, so testers in Bangladesh can sign in.
 *
 * Fictional numbers: Ofcom reserves +44 7700 900000–900999 for TV and drama, so it is the
 * safe range for sample data. libphonenumber (correctly) calls them invalid; outside
 * production they are accepted so seeded accounts can sign in during development.
 */

export const DEFAULT_PHONE_REGION: CountryCode = 'GB';

const OFCOM_DRAMA_MOBILE = /^\+447700900\d{3}$/;

export function isFictionalUkNumber(e164: string): boolean {
  return OFCOM_DRAMA_MOBILE.test(e164);
}

export type PhoneParseResult =
  { ok: true; e164: string; country: CountryCode | undefined; fictional: boolean } | { ok: false };

export function normalizePhone(
  input: string,
  options: { allowFictional: boolean; defaultRegion?: CountryCode },
): PhoneParseResult {
  const trimmed = input.trim();
  if (trimmed.length === 0 || trimmed.length > 32) return { ok: false };

  const parsed = parsePhoneNumberFromString(trimmed, options.defaultRegion ?? DEFAULT_PHONE_REGION);
  if (!parsed) return { ok: false };

  const e164 = parsed.number;
  if (isFictionalUkNumber(e164)) {
    return options.allowFictional
      ? { ok: true, e164, country: 'GB', fictional: true }
      : { ok: false };
  }
  if (!parsed.isValid()) return { ok: false };
  return { ok: true, e164, country: parsed.country, fictional: false };
}

/** For logs and terminal output: "+44•••••••123". Never log a full phone number. */
export function maskPhone(e164: string): string {
  return `${e164.slice(0, 3)}${'•'.repeat(Math.max(0, e164.length - 6))}${e164.slice(-3)}`;
}
