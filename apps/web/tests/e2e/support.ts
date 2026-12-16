import AxeBuilder from '@axe-core/playwright';
import { test as base, type BrowserContext, expect, type Page } from '@playwright/test';
import { FakeApi, OTP } from './fake-api';

/** `api`: the stand-in for this test's browser. Fails the test on a script or policy error. */
export const test = base.extend<{ api: FakeApi }>({
  api: async ({ context }, provide) => {
    const api = new FakeApi();
    await api.install(context);
    const errors = watchErrors(context);
    await provide(api);
    expect(errors).toEqual([]);
  },
});

export { expect };

export function watchErrors(context: BrowserContext): string[] {
  const errors: string[] = [];
  context.on('weberror', (error) => errors.push(error.error().message));
  context.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) errors.push(message.text());
  });
  return errors;
}

/** WCAG 2.2 A and AA, as far as a machine can tell, and nothing wider than the screen. */
export async function expectAccessible(page: Page): Promise<void> {
  // Entrances fade in; colours are only final once they have finished.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((each) => each.effect?.getComputedTiming().iterations === 1)
        .map((each) => each.finished.catch(() => undefined)),
    ).then(() => undefined),
  );
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    .analyze();
  expect(
    violations.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.html).join(' | ')}`),
  ).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
}

export async function signIn(page: Page): Promise<void> {
  await page.getByLabel('Mobile number').fill('07700 900123');
  await page.keyboard.press('Enter');
  await page.getByLabel('Code from the text message').pressSequentially(OTP);
}
