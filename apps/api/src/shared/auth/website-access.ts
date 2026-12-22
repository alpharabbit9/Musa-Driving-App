/**
 * What students and instructors can use when signed in on the website (ADR-011): signing in,
 * joining a class, and running it from inside the room. Everything else is in the app. Admins
 * aren't limited: the website has their admin pages.
 *
 * An allow list, so a new route stays closed to the website until it is added here.
 */
const ALLOWED: readonly RegExp[] = [
  /^(GET|POST|PATCH) \/auth\//,
  /^POST \/meetings\/join-by-code$/,
  /^GET \/meetings\/[^/]+(\/(controls|join-code))?$/,
  /^POST \/meetings\/[^/]+\/(join|start|end|lock|unlock|mute-all)$/,
  /^(POST|PATCH) \/meetings\/[^/]+\/participants\//,
];

export function allowedOnWebsite(method: string, url: string): boolean {
  const path = (url.split('?')[0] ?? '').replace(/^\/api\/v1/, '');
  return ALLOWED.some((route) => route.test(`${method} ${path}`));
}
