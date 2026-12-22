import { describe, expect, it } from 'vitest';
import { allowedOnWebsite } from '../../src/shared/auth/website-access.js';

const allowed = (request: string) => {
  const [method = '', path = ''] = request.split(' ');
  return allowedOnWebsite(method, `/api/v1${path}`);
};

describe('what students and instructors can call from the website', () => {
  it.each([
    'GET /auth/me',
    'POST /auth/registration',
    'POST /meetings/join-by-code',
    'GET /meetings/1',
    'GET /meetings/1/controls',
    'GET /meetings/1/join-code?fresh=true',
    'POST /meetings/1/join',
    'POST /meetings/1/start',
    'POST /meetings/1/mute-all',
    'PATCH /meetings/1/participants/2/permissions',
    'POST /meetings/1/participants/2/remove',
  ])('%s', (request) => {
    expect(allowed(request)).toBe(true);
  });

  it.each([
    'GET /meetings',
    'GET /meetings?q=/auth/me',
    'POST /meetings',
    'PATCH /meetings/1',
    'POST /meetings/1/cancel',
    'POST /meetings/1/join-codes',
    'GET /meetings/1/attendance',
    'GET /admin/users',
    'GET /admin/auth/me',
    'GET /groups/1',
    'GET /users/me',
    'GET /notifications',
  ])('not %s', (request) => {
    expect(allowed(request)).toBe(false);
  });
});
