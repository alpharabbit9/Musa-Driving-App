import type { Browser, BrowserContext, BrowserContextOptions, Page } from '@playwright/test';
import { CODE, FakeApi, FakeClass } from './fake-api';
import { expect, expectAccessible, test, watchErrors } from './support';

declare global {
  interface Window {
    openCameras: MediaStreamTrack[];
    plugCameraIn: () => void;
    unplugCamera: () => void;
  }
}

/** Two people in a real LiveKit room, each in their own browser, with Chrome's fake camera. */
interface Visitor {
  page: Page;
  context: BrowserContext;
  errors: string[];
}

const visitors: Visitor[] = [];
const asHost = { host: true, name: 'Daniel Hughes' };

async function visit(
  browser: Browser,
  options: BrowserContextOptions,
  group: FakeClass,
  who: Partial<FakeApi> = {},
): Promise<Page> {
  const context = await browser.newContext(options);
  const api = Object.assign(new FakeApi(group), { signedIn: true, ...who });
  await api.install(context);
  await context.addInitScript(() => {
    // Not the blank tab before the page, which has no cameras.
    if (!isSecureContext) return;
    window.openCameras = [];
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    const opening: typeof open = async (wanted) => {
      const stream = await open(wanted);
      window.openCameras.push(...stream.getVideoTracks());
      return stream;
    };
    window.plugCameraIn = () => {
      navigator.mediaDevices.getUserMedia = opening;
    };
    window.plugCameraIn();
    // What the page sees when the camera is unplugged and there isn't another.
    window.unplugCamera = () => {
      navigator.mediaDevices.getUserMedia = () =>
        Promise.reject(new DOMException('Requested device not found', 'NotFoundError'));
      for (const track of window.openCameras) {
        if (track.readyState === 'ended') continue;
        track.stop();
        track.dispatchEvent(new Event('ended'));
      }
    };
  });
  const page = await context.newPage();
  visitors.push({ context, page, errors: watchErrors(context) });
  await page.goto(`/join/${CODE}`);
  return page;
}

test.afterEach(async () => {
  for (const { context, errors } of visitors.splice(0)) {
    expect(errors).toEqual([]);
    await context.close();
  }
});

/**
 * Turns the camera on before going in. On a busy computer Chrome's fake camera sometimes opens but
 * never sends a picture, and Chrome then closes it: off and on again, as a person would.
 */
async function turnOnCamera(page: Page): Promise<void> {
  const camera = page.getByRole('switch', { name: /Camera/ });
  const width = () =>
    page.evaluate(() => document.querySelector<HTMLVideoElement>('.preview video')?.videoWidth);
  await expect(async () => {
    if (await camera.isChecked()) await camera.click();
    await camera.click();
    await expect.poll(width, { timeout: 5_000 }).toBeGreaterThan(16);
  }).toPass({ timeout: 30_000 });
}

/** The video is really playing, not just a tile with a name. */
async function expectPicture(page: Page, name: string): Promise<void> {
  const video = page.locator('.person-tile', { hasText: name }).locator('video').first();
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => element.videoWidth))
    .toBeGreaterThan(16);
}

test('a host starts the class and a waiting student comes in', async ({
  browser,
  contextOptions,
}) => {
  test.setTimeout(90_000);
  const group = new FakeClass();
  group.status = 'SCHEDULED';
  const student = await visit(browser, contextOptions, group);
  await student.getByRole('button', { name: 'Enter class' }).click();
  await expect(student.getByText('Waiting for the class to start')).toBeVisible();
  await expectAccessible(student);

  const host = await visit(browser, contextOptions, group, asHost);
  await turnOnCamera(host);
  await host.getByRole('switch', { name: /Microphone/ }).click();
  await expectAccessible(host);
  await host.getByRole('button', { name: 'Start class' }).click();
  await expect(host.getByRole('group', { name: 'Class controls' })).toBeVisible();

  // The student's page checks every 15–20 seconds.
  await expect(student.getByText('2 people')).toBeVisible({ timeout: 30_000 });
  await expectPicture(student, 'Daniel Hughes');
  await expectAccessible(student);
});

test('in the class: chat, host controls, sharing, leaving', async ({
  browser,
  contextOptions,
  isMobile,
}) => {
  test.setTimeout(120_000);
  const group = new FakeClass();
  const host = await visit(browser, contextOptions, group, asHost);
  await host.getByRole('button', { name: 'Enter class' }).click();
  const student = await visit(browser, contextOptions, group);
  await student.getByRole('switch', { name: /Microphone/ }).click();
  await turnOnCamera(student);
  await student.getByRole('button', { name: 'Enter class' }).click();
  await expect(host.getByText('2 people')).toBeVisible();
  await expectPicture(host, 'Oliver Bennett');

  await test.step('chat', async () => {
    await student.getByRole('button', { name: 'Chat' }).click();
    await expect(student.getByText('No messages yet')).toBeVisible();
    await student.getByRole('textbox', { name: 'Message' }).fill('What does this sign mean?');
    await student.keyboard.press('Enter');
    await host.getByRole('button', { name: 'Chat, 1 new' }).click();
    await expect(host.getByRole('log')).toContainText('What does this sign mean?');
    await expect(host.getByRole('log')).toContainText('Oliver Bennett');
    await expectAccessible(host);
    await host.keyboard.press('Escape');
    await expect(host.getByRole('button', { name: 'Chat' })).toBeFocused();
    await student.getByRole('button', { name: 'Close' }).click();
  });

  await test.step('the host mutes', async () => {
    const mic = student.getByRole('button', { name: 'Mic' });
    await expect(mic).toHaveAttribute('aria-pressed', 'true');
    await host.getByRole('button', { name: /People/ }).click();
    await expectAccessible(host);
    await host.getByRole('button', { name: 'Mute all students' }).click();
    await expect(host.getByText('1 student muted.')).toBeVisible();
    await expect(student.getByText('A host muted you.')).toBeVisible();
    await expect(mic).toHaveAttribute('aria-pressed', 'false');
    await mic.click();
    await expect(mic).toHaveAttribute('aria-pressed', 'true');
  });

  await test.step('the host locks, and shares the link', async () => {
    await host.getByRole('button', { name: 'Lock the class' }).click();
    await expect(host.getByText('2 people · Locked')).toBeAttached();
    await host.getByRole('button', { name: 'Share link and code' }).click();
    const dialog = host.getByRole('dialog', { name: 'Share link and code' });
    await expect(dialog).toContainText(`join.example.test/join/${CODE}`);
    await expectAccessible(host);
    await host.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await host.getByRole('button', { name: 'Close' }).click();
  });

  if (!isMobile) {
    await test.step('the host shares a screen', async () => {
      await host.getByRole('button', { name: 'Share your screen' }).click();
      await expect(host.getByText('You’re sharing your screen')).toBeVisible();
      await expectPicture(student, 'Daniel Hughes · screen');
      await host.getByRole('button', { name: 'Stop sharing' }).click();
      await expect(student.getByText('Daniel Hughes · screen')).toHaveCount(0);
    });
  }

  await test.step('everyone in a grid', async () => {
    await student.getByRole('button', { name: 'Show everyone in a grid' }).click();
    await expect(student.locator('.room__body--grid .person-tile')).toHaveCount(2);
    await expectAccessible(student);
  });

  await test.step('the student leaves and comes back', async () => {
    await student.getByRole('button', { name: 'Leave' }).click();
    await student.getByRole('button', { name: 'Leave class' }).click();
    await expect(student.getByRole('heading', { name: 'You left the class' })).toBeFocused();
    await expect(host.getByText('Only you so far')).toBeVisible();
    await expectAccessible(student);
    await student.getByRole('button', { name: 'Join again' }).click();
    await expect(host.getByText('2 people')).toBeVisible();
  });

  await test.step('the host ends the class', async () => {
    await host.getByRole('button', { name: 'Leave' }).click();
    await host.getByRole('button', { name: 'End class for everyone' }).click();
    for (const page of [host, student]) {
      await expect(page.getByRole('heading', { name: 'The class has finished' })).toBeVisible();
    }
  });
});

test('removed by the host', async ({ browser, contextOptions }) => {
  const group = new FakeClass();
  const host = await visit(browser, contextOptions, group, asHost);
  await host.getByRole('button', { name: 'Enter class' }).click();
  const student = await visit(browser, contextOptions, group);
  await student.getByRole('button', { name: 'Enter class' }).click();
  await host.getByRole('button', { name: /People/ }).click();
  await host.getByRole('button', { name: 'Remove Oliver Bennett' }).click();
  await host.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(student.getByRole('heading', { name: 'You were removed' })).toBeVisible();
  await expect(host.getByText('Only you so far')).toBeAttached();
});

test('a class where students can’t use the camera', async ({ browser, contextOptions }) => {
  const group = new FakeClass();
  group.studentsMayUseCamera = false;
  const student = await visit(browser, contextOptions, group);
  await expect(student.getByText('Turned off for students in this class')).toBeVisible();
  await expect(student.getByRole('switch')).toHaveCount(1);
  await student.getByRole('button', { name: 'Enter class' }).click();
  await expect(
    student.getByRole('button', { name: 'Camera, turned off by the host' }),
  ).toBeDisabled();
});

test('a camera that stops by itself', async ({ browser, contextOptions }) => {
  const student = await visit(browser, contextOptions, new FakeClass());
  const stopped = student.getByText('Your camera stopped.');

  await test.step('before going in', async () => {
    await turnOnCamera(student);
    await student.evaluate(() => window.unplugCamera());
    await expect(stopped).toBeVisible();
    await expect(student.getByRole('switch', { name: /Camera/ })).not.toBeChecked();
    await expectAccessible(student);
    await student.evaluate(() => window.plugCameraIn());
  });

  await test.step('in the class, without blaming the host', async () => {
    await turnOnCamera(student);
    await student.getByRole('button', { name: 'Enter class' }).click();
    const camera = student.getByRole('button', { name: 'Camera', exact: true });
    await expect(camera).toHaveAttribute('aria-pressed', 'true');
    await expect(camera).toBeEnabled();
    await student.evaluate(() => window.unplugCamera());
    await expect(stopped).toBeVisible();
    await expect(camera).toHaveAttribute('aria-pressed', 'false');
    await expect(student.getByText(/A host/)).toHaveCount(0);
  });

  await test.step('while the page is still sending it', async () => {
    await student.reload();
    await turnOnCamera(student);
    await student.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/unbound-method -- called with its `this` below
      const send = RTCPeerConnection.prototype.addTransceiver;
      RTCPeerConnection.prototype.addTransceiver = function (what, init) {
        if (typeof what === 'object' && what.kind === 'video') setTimeout(window.unplugCamera);
        return send.call(this, what, init);
      };
    });
    await student.getByRole('button', { name: 'Enter class' }).click();
    await expect(stopped).toBeVisible();
    const camera = student.getByRole('button', { name: 'Camera', exact: true });
    await expect(camera).toHaveAttribute('aria-pressed', 'false');
    await expect(camera).toBeEnabled();
  });
});
