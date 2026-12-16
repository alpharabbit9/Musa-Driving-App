/** Join codes as people type, paste and tap them: `ABCD-EFGH`, 8 letters and digits. */

const RAW_LENGTH = 8;

/** Formats as the person types: upper-case, with the dash after four characters. */
export function formatCode(input: string): string {
  const raw = clean(input).slice(0, RAW_LENGTH);
  return raw.length > 4 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : raw;
}

export function isWholeCode(code: string): boolean {
  return clean(code).length === RAW_LENGTH;
}

/**
 * What someone typed or pasted into the code field. People paste the whole link, or the whole
 * message, so a link's code is picked out of the text first.
 */
export function codeFromText(text: string): string {
  const link = /\/join\/([A-Za-z0-9]{4}[-\s]?[A-Za-z0-9]{4})/.exec(text);
  return formatCode(link?.[1] ?? text);
}

/** The code in this page's own address (`/join/ABCD-EFGH`), or null when there is none. */
export function codeFromPath(path: string): string | null {
  const match = /^\/join\/([^/]+)\/?$/.exec(path);
  if (!match?.[1]) return null;
  try {
    const code = formatCode(decodeURIComponent(match[1]));
    return isWholeCode(code) ? code : null;
  } catch {
    return null;
  }
}

function clean(text: string): string {
  return text.toUpperCase().replace(/[^A-Z0-9]/g, '');
}
