import { CODE, OTP } from './fake-api';
import { expect, expectAccessible, signIn, test } from './support';

const title = 'Road signs and markings';

test('a link: sign in, then the class', async ({ page, api }) => {
  await page.goto(`/join/${CODE}`);
  await expect(page.getByRole('heading', { name: 'Sign in to join' })).toBeVisible();
  // The code doesn't stay in the address bar or the history.
  expect(new URL(page.url()).pathname).toBe('/');
  await expectAccessible(page);

  await page.getByLabel('Mobile number').fill('123');
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(
    'Enter a valid mobile number.',
  );
  expect(api.calls).not.toContain('POST /auth/otp/request');

  await page.getByLabel('Mobile number').fill('07700 900123');
  await page.keyboard.press('Enter');
  await expect(page.getByText('+44 7700 900123')).toBeVisible();
  await expect(page.getByRole('button', { name: /Send a new code in/ })).toBeDisabled();
  await expectAccessible(page);

  await page.getByLabel('Code from the text message').pressSequentially('999999');
  await expect(page.getByRole('main').getByRole('alert')).toContainText(
    'You have 4 attempts left.',
  );
  await page.getByLabel('Code from the text message').pressSequentially(OTP);
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Enter class' })).toBeVisible();
  await expectAccessible(page);
});

test('a phone that reloads the page while the person reads the text', async ({ page, api }) => {
  await page.goto(`/join/${CODE}`);
  await page.getByLabel('Mobile number').fill('07700 900123');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Code from the text message')).toBeVisible();
  await page.reload();
  await page.getByLabel('Code from the text message').pressSequentially(OTP);
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  expect(api.calls.filter((call) => call === 'POST /auth/otp/request')).toHaveLength(1);
});

test('no link: type or paste the code', async ({ page, api }) => {
  api.signedIn = true;
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Join your class' })).toBeVisible();
  await expectAccessible(page);

  const field = page.getByLabel('Join code');
  await field.pressSequentially('abcd');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(
    'Enter all 8 characters of the code.',
  );

  await field.fill('zzzzzzzz');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main').getByRole('alert')).toContainText('doesn’t match a class');
  await expect(field).toHaveValue('ZZZZ-ZZZZ');

  await field.fill(`Join here: https://join.example.test/join/${CODE}`);
  await expect(field).toHaveValue(CODE);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
});

test('a new number asks for approval, and comes in once approved', async ({ page, api }) => {
  Object.assign(api, { status: 'PENDING_APPROVAL', scope: 'STATUS_ONLY', name: null });
  await page.goto(`/join/${CODE}`);
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Ask to be approved' })).toBeVisible();
  await expectAccessible(page);

  await page.getByLabel('Full name').fill('R2D2');
  await page.getByRole('button', { name: 'Ask for approval' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Use letters');
  await page.getByLabel('Full name').fill('  Siân   O’Brien ');
  await page.getByRole('button', { name: 'Ask for approval' }).click();
  await expect(page.getByRole('heading', { name: 'Waiting for approval' })).toBeVisible();
  expect(api.name).toBe("Siân O'Brien");
  await expectAccessible(page);

  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(page.getByText('Still waiting')).toBeVisible();

  // Closing and opening the page comes back to the same place.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Waiting for approval' })).toBeVisible();

  api.status = 'ACTIVE';
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(page.getByText('You’re approved. Sign in once more')).toBeVisible();
  api.scope = 'FULL';
  await signIn(page);
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
});

const blocks = [
  {
    name: 'signed in on the app',
    refusal: { status: 409, code: 'ACTIVE_SESSION_EXISTS', details: { signedInOn: 'APP' } },
    heading: 'You’re signed in on the app',
    text: 'one device at a time',
  },
  {
    name: 'signed in on another browser',
    refusal: { status: 409, code: 'ACTIVE_SESSION_EXISTS', details: { signedInOn: 'WEB' } },
    heading: 'Signed in on another browser',
    text: '30 minutes',
  },
  {
    name: 'suspended',
    refusal: { status: 403, code: 'ACCOUNT_SUSPENDED', details: { reason: 'Shared the code.' } },
    heading: 'Account suspended',
    text: 'Shared the code.',
  },
  {
    name: 'not approved',
    refusal: { status: 403, code: 'ACCOUNT_REJECTED' },
    heading: 'Registration not approved',
    text: 'contact the school',
  },
  {
    name: 'deactivated',
    refusal: { status: 403, code: 'ACCOUNT_DEACTIVATED' },
    heading: 'Account deactivated',
    text: 'Contact the school',
  },
];
for (const { name, refusal, heading, text } of blocks) {
  test(`can’t sign in: ${name}`, async ({ page, api }) => {
    api.refuse['/auth/web/verify'] = { message: 'No.', ...refusal };
    await page.goto(`/join/${CODE}`);
    await signIn(page);
    await expect(page.getByRole('heading', { name: heading })).toBeFocused();
    await expect(page.getByRole('main')).toContainText(text);
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Back to sign in' }).click();
    await expect(page.getByLabel('Mobile number')).toBeVisible();
  });
}

test('signed in but not allowed into this class', async ({ page, api }) => {
  api.signedIn = true;
  api.notEligible = { reason: 'NOT_ENROLLED', message: 'You’re not in this class’s group.' };
  await page.goto(`/join/${CODE}`);
  await expect(page.getByRole('heading', { name: 'You can’t join this class' })).toBeFocused();
  await expect(page.getByText('You’re not in this class’s group.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Use another code' }).click();
  await expect(page.getByLabel('Join code')).toHaveValue('');
});

test('too early, then open', async ({ page, api }) => {
  api.signedIn = true;
  api.notEligible = { reason: 'NOT_OPEN_YET', message: 'This class isn’t open yet.' };
  await page.goto(`/join/${CODE}`);
  await expect(page.getByRole('heading', { name: 'Not open yet' })).toBeVisible();
  await expect(page.getByText(/Opens .* UK time/)).toBeVisible();
  api.notEligible = null;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('button', { name: 'Enter class' })).toBeVisible();
});

test('no connection, then back', async ({ page, api }) => {
  api.signedIn = true;
  api.refuse['/auth/web/refresh'] = 'offline';
  await page.goto(`/join/${CODE}`);
  await expect(page.getByRole('heading', { name: 'No connection' })).toBeVisible();
  await expectAccessible(page);
  api.refuse = {};
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
});

test('signed out by the school while the page is open', async ({ page, api }) => {
  api.signedIn = true;
  await page.goto('/');
  await expect(page.getByLabel('Join code')).toBeVisible();
  const ended = {
    status: 401,
    code: 'SESSION_REVOKED',
    message: 'Signed out.',
    details: { reason: 'ADMIN_REVOKED' },
  };
  api.refuse = { '/auth/web/refresh': ended, '/meetings/join-by-code': ended };
  await page.getByLabel('Join code').fill(CODE);
  await page.keyboard.press('Enter');
  await expect(page.getByText('The school signed you out.')).toBeVisible();
});

test('suspended while the page is open', async ({ page, api }) => {
  api.signedIn = true;
  await page.goto('/');
  api.refuse['/meetings/join-by-code'] = {
    status: 403,
    code: 'ACCOUNT_SUSPENDED',
    message: 'Suspended.',
    details: { reason: 'Shared the code.' },
  };
  await page.getByLabel('Join code').fill(CODE);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Account suspended' })).toBeVisible();
  await expect(page.getByText('Shared the code.')).toBeVisible();
});

test('signs out', async ({ page, api }) => {
  api.signedIn = true;
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign out Oliver Bennett' }).click();
  await expect(page.getByRole('button', { name: /Sign out/ })).toHaveCount(0);
  expect(api.signedIn).toBe(false);
});

test('an address that isn’t ours', async ({ page }) => {
  await page.goto('/404.html');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await expectAccessible(page);
});
