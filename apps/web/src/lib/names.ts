/** The same rules as the API's `personNameSchema` and the app's name_rules.dart. */
export const NAME_MAX = 100;

const ALLOWED = /^[\p{L}\p{M}][\p{L}\p{M}' .-]*$/u;

/** Trims, collapses runs of spaces and straightens curly apostrophes (O’Brien). */
export function tidyName(input: string): string {
  return input.trim().replace(/\s+/g, ' ').replace(/[‘’]/g, "'");
}

/** What to fix, or null when the name is fine. */
export function nameProblem(input: string): string | null {
  const name = tidyName(input);
  if (name === '') return 'Enter your name.';
  if (name.length < 2) return 'Enter at least 2 letters.';
  if (name.length > NAME_MAX) return `Use ${NAME_MAX} characters or fewer.`;
  if (!ALLOWED.test(name)) return 'Use letters, spaces, hyphens and apostrophes only.';
  return null;
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0]?.[0] ?? '?';
  const last = words.length > 1 ? (words.at(-1)?.[0] ?? '') : '';
  return (first + last).toUpperCase();
}
