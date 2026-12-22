// Serves out/ the way Caddy does in production (infra/deployment/Caddyfile): one page at
// /join/<code>, one at every address under /admin, the API's few paths passed on, the same headers. For Playwright and local checks.
//
//   PORT (3100), API_ORIGIN (http://localhost:3000)
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { extname } from 'node:path';

const out = new URL('../out/', import.meta.url);
const port = Number(process.env.PORT || 3100);
const api = new URL(process.env.API_ORIGIN || 'http://localhost:3000');

const PASSED_ON =
  /^\/api\/v1\/(auth\/web\/|auth\/otp\/request$|auth\/registration|(meetings|groups)(\/|$)|attendance\/|admin\/)/;
const TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

createServer(async (incoming, response) => {
  const { pathname } = new URL(incoming.url, 'http://site');
  response.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader(
    'Permissions-Policy',
    'camera=(self), microphone=(self), display-capture=(self)',
  );

  if (pathname.startsWith('/api/')) {
    if (!PASSED_ON.test(pathname)) return void response.writeHead(404).end();
    const upstream = request(
      new URL(incoming.url, api),
      { method: incoming.method, headers: { ...incoming.headers, host: api.host } },
      (answer) => {
        response.writeHead(answer.statusCode, answer.headers);
        answer.pipe(response);
      },
    );
    upstream.on('error', () => response.writeHead(502).end());
    return void incoming.pipe(upstream);
  }

  const name =
    pathname === '/' || pathname.startsWith('/join/')
      ? '/index.html'
      : pathname === '/admin' || pathname.startsWith('/admin/')
        ? '/admin.html'
        : pathname;
  const file = new URL(`.${decodeURI(name)}`, out);
  const found =
    file.href.startsWith(out.href) && (await stat(file).catch(() => null))?.isFile() === true;
  if (!found)
    return void response.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  response.writeHead(200, {
    'Content-Type': TYPES[extname(file.pathname)] ?? 'application/octet-stream',
    'Cache-Control': name.startsWith('/_next/static/')
      ? 'public, max-age=31536000, immutable'
      : 'no-cache',
  });
  createReadStream(file).pipe(response);
}).listen(port, () => console.log(`Join website on http://localhost:${port}`));
