import { CODE } from './fake-api';
import { expect, expectAccessible, signIn, test } from './support';

test('admins sign in and land on the page they asked for', async ({ page, api }) => {
  api.admin = true;
  await page.goto('/admin/registrations');
  await expect(page.getByRole('heading', { name: 'Admin sign in' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Every learner, on the road' })).toBeVisible();
  const picture = page.locator('.scene__picture');
  await expect
    .poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
  await expectAccessible(page);

  await page.getByLabel('Mobile number').fill('07700 900123');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Code from the text message')).toBeVisible();
  // The picture side stays while the form changes.
  await expect(picture).toBeVisible();
  await expectAccessible(page);

  await page.getByRole('button', { name: 'Change number' }).click();
  await signIn(page);
  await expect(page).toHaveURL('/admin/registrations');
  await expect(page.getByRole('heading', { name: 'Registrations' })).toBeVisible();
  await expectAccessible(page);
});

test('approving a student, then Back', async ({ page, api }) => {
  Object.assign(api, { admin: true, signedIn: true });
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Hello, Oliver' })).toBeVisible();
  await expectAccessible(page);

  await page.getByRole('link', { name: /2 registrations to review/ }).click();
  await page.getByRole('button', { name: 'Approve Jack Thompson' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Approve Jack Thompson?');
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('Jack Thompson approved')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve Jack Thompson' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Approve Emily Davies' })).toBeVisible();

  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Hello, Oliver' })).toBeVisible();
  await expect(page.getByRole('link', { name: /1 registration to review/ })).toBeVisible();
});

for (const host of [false, true]) {
  test(`${host ? 'an instructor' : 'a student'} can’t open the admin pages`, async ({
    page,
    api,
  }) => {
    api.host = host;
    await page.goto('/admin/people');
    await signIn(page);
    await expect(page.getByRole('heading', { name: 'Join your class' })).toBeVisible();
    await expect(page.getByText('The admin pages are for the school’s admins.')).toBeVisible();
    await expect(page.getByRole('link', { name: /Admin|Sign in/ })).toHaveCount(0);
    expect(api.calls.filter((call) => call.includes('/admin/'))).toEqual([]);

    // Their class still opens.
    await page.getByLabel('Join code').fill(CODE);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Road signs and markings' })).toBeVisible();
  });
}

test('from the admin sign-in to joining a class, and back', async ({ page, api }) => {
  await page.goto('/admin');
  await page.getByRole('button', { name: 'Join a class instead' }).click();
  await expect(page.getByRole('heading', { name: 'Join your class' })).toBeVisible();
  await expect(page.locator('.scene__picture')).toHaveCount(0);
  const signInLink = page.getByRole('banner').getByRole('link', { name: 'Sign in' });
  await expect(signInLink).toBeInViewport();
  await expectAccessible(page);
  await signInLink.click();
  await expect(page.getByRole('heading', { name: 'Admin sign in' })).toBeVisible();
  expect(api.calls).not.toContain('POST /auth/otp/request');
});
