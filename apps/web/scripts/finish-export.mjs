// Runs after `next build`, on the files in out/:
//
// 1. Puts a Content-Security-Policy in every page, with the hash of each inline script Next wrote,
//    so no other script can run. (Caddy adds what a <meta> can't say: frame-ancestors, HSTS.)
// 2. Writes the two files that let class links open the app (app-links.json).
//
// LIVEKIT_HOSTS: where browsers reach LiveKit, separated by spaces. Default: LiveKit Cloud.
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';

const out = new URL('../out/', import.meta.url);
const hosts = process.env.LIVEKIT_HOSTS || 'https://*.livekit.cloud wss://*.livekit.cloud';

const pages = (await readdir(out, { recursive: true })).filter((name) => name.endsWith('.html'));
for (const page of pages) {
  const file = new URL(page.replaceAll('\\', '/'), out);
  const html = await readFile(file, 'utf8');
  const inline = [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)];
  const hashes = inline.map(
    ([, script]) => `'sha256-${createHash('sha256').update(script).digest('base64')}'`,
  );
  const policy = [
    "default-src 'none'",
    `script-src 'self' ${[...new Set(hashes)].join(' ')}`,
    "style-src 'self'",
    "font-src 'self'",
    // Profile photos come from the file store, on links that expire.
    "img-src 'self' data: https:",
    "media-src 'self' blob:",
    `connect-src 'self' ${hosts}`,
    "base-uri 'none'",
    "form-action 'self'",
  ].join('; ');
  const withPolicy = html.replace(
    /<head>(<meta charSet="utf-8"\/>)?/,
    (head) => `${head}<meta http-equiv="Content-Security-Policy" content="${policy}"/>`,
  );
  if (withPolicy === html) throw new Error(`No <head> in ${page}`);
  await writeFile(file, withPolicy);
}

const links = JSON.parse(await readFile(new URL('../app-links.json', import.meta.url), 'utf8'));
const wellKnown = new URL('.well-known/', out);
const write = async (name, content) => {
  await mkdir(wellKnown, { recursive: true });
  await writeFile(new URL(name, wellKnown), JSON.stringify(content, null, 2));
};
if (links.androidCertSha256.length > 0) {
  await write('assetlinks.json', [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: links.androidPackage,
        sha256_cert_fingerprints: links.androidCertSha256,
      },
    },
  ]);
} else console.warn('app-links.json has no Android fingerprint: links won’t open the Android app.');
if (links.appleAppId) {
  await write('apple-app-site-association', {
    applinks: { details: [{ appIDs: [links.appleAppId], components: [{ '/': '/join/*' }] }] },
  });
} else console.warn('app-links.json has no Apple app id: links won’t open the iPhone app.');

console.log(`Finished ${pages.length} pages.`);
