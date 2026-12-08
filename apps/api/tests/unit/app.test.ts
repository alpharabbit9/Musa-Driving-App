import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildTestApp } from '../helpers/test-app.js';

describe('GET /health', () => {
  it('returns ok with a request id, without running readiness checks', async () => {
    let checked = false;
    const app = buildTestApp({
      readinessChecks: [
        {
          name: 'db',
          check: () => {
            checked = true;
            return Promise.resolve();
          },
        },
      ],
    });

    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ status: 'ok' });
    expect(res.body.meta.requestId).toMatch(/^req_[a-f0-9]{32}$/);
    expect(res.headers['x-request-id']).toBe(res.body.meta.requestId);
    expect(checked).toBe(false);
  });

  it('reuses a safe caller-supplied request id and ignores an unsafe one', async () => {
    const app = buildTestApp();

    const safe = await request(app).get('/health').set('x-request-id', 'client_abc12345');
    expect(safe.headers['x-request-id']).toBe('client_abc12345');

    const unsafe = await request(app).get('/health').set('x-request-id', 'bad id <script>');
    expect(unsafe.headers['x-request-id']).toMatch(/^req_/);
  });

  it('sets security headers and hides the framework', async () => {
    const res = await request(buildTestApp()).get('/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
});

describe('GET /ready', () => {
  it('returns ready when every dependency check passes', async () => {
    const res = await request(buildTestApp()).get('/ready');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ status: 'ready' });
  });

  it('returns 503 without leaking which dependency failed or why', async () => {
    const app = buildTestApp({
      readinessChecks: [
        {
          name: 'database',
          check: async () => Promise.reject(new Error('password auth failed for musa')),
        },
      ],
    });

    const res = await request(app).get('/ready');

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(JSON.stringify(res.body)).not.toMatch(/password|database|musa/);
  });

  it('treats a hanging dependency as not ready', async () => {
    const app = buildTestApp({
      readinessChecks: [{ name: 'slow', check: () => new Promise(() => {}) }],
    });
    const res = await request(app).get('/ready');
    expect(res.status).toBe(503);
  }, 10_000);
});

describe('error envelope', () => {
  it('returns ROUTE_NOT_FOUND for unknown paths', async () => {
    const res = await request(buildTestApp()).get('/api/v1/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: {
        code: 'ROUTE_NOT_FOUND',
        message: expect.any(String),
        details: null,
        requestId: expect.stringMatching(/^req_/),
      },
    });
  });

  it('rejects malformed JSON with MALFORMED_JSON', async () => {
    const res = await request(buildTestApp())
      .post('/api/v1/anything')
      .set('content-type', 'application/json')
      .send('{"broken":');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('MALFORMED_JSON');
  });

  it('rejects oversized bodies with PAYLOAD_TOO_LARGE', async () => {
    const res = await request(buildTestApp())
      .post('/api/v1/anything')
      .set('content-type', 'application/json')
      .send(JSON.stringify({ text: 'x'.repeat(5_000) }));
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});

describe('CORS', () => {
  it('allows requests without an Origin header (mobile app)', async () => {
    const res = await request(buildTestApp()).get('/health');
    expect(res.status).toBe(200);
  });

  it('allows an allowlisted browser origin', async () => {
    const res = await request(buildTestApp())
      .get('/health')
      .set('origin', 'https://app.example.test');
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('https://app.example.test');
  });

  it('rejects an unknown browser origin', async () => {
    const res = await request(buildTestApp()).get('/health').set('origin', 'https://evil.test');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
  });
});

describe('API docs', () => {
  it('serves the OpenAPI document when enabled', async () => {
    const res = await request(buildTestApp()).get('/api/openapi.json');
    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe('3.1.0');
    expect(res.body.paths['/health']).toBeDefined();
  });

  it('does not expose docs when disabled', async () => {
    const app = buildTestApp({ env: { API_DOCS_ENABLED: false } });
    const res = await request(app).get('/api/openapi.json');
    expect(res.status).toBe(404);
  });
});
