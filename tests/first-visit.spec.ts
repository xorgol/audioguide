import { test, expect, Page } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] } });

const keyframes = (page: Page) => page.locator('#tl-lanes .tl-kf').count();

test('the editor opens the demo with its effects in view', async ({ page }) => {
  await page.goto('/editor.html');
  await expect.poll(() => keyframes(page)).toBeGreaterThan(20);
  const rows = page.locator('#tl-labels-rows .tl-label');
  for (let i = 0; i < 4; i++) {
    await expect(rows.nth(i)).toContainText(['Script', 'FX1', 'FX2', 'FX3'][i]);
    await expect(rows.nth(i)).toBeInViewport({ ratio: 1 });
  }
});

test('an untouched empty project gives way to the demo, saved work does not', async ({ page }) => {
  await page.goto('/editor.html');
  await expect.poll(() => keyframes(page)).toBeGreaterThan(20);
  page.on('dialog', (d) => d.accept());
  await page.click('#new-project');
  await expect.poll(() => keyframes(page)).toBe(0);
  await page.waitForTimeout(600);
  await page.reload(); // New means empty, also after a reload
  await page.waitForTimeout(800);
  expect(await keyframes(page)).toBe(0);

  // What an earlier version left behind just by being opened.
  await page.evaluate(() => {
    localStorage.removeItem('emuse_audioguide_blank');
    const blank = JSON.parse(localStorage.getItem('emuse_audioguide_autosave')!);
    blank.audioTracks[0].src = 'demo.mp3';
    // Set after the page's own save on the way out.
    window.addEventListener('pagehide', () => localStorage.setItem('emuse_audioguide_autosave', JSON.stringify(blank)));
  });
  await page.reload();
  await expect.poll(() => keyframes(page)).toBeGreaterThan(20);

  await page.click('#new-project');
  await page.evaluate(() => localStorage.removeItem('emuse_audioguide_blank'));
  await page.click('#add-keyframe');
  await page.waitForTimeout(600);
  await page.reload();
  await page.waitForTimeout(800);
  expect(await keyframes(page)).toBe(1);
});

test('the leftover service worker cleans up after itself', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const old = await caches.open('pwa-cache');
    await old.put('/demo.mp3', new Response('old narration'));
    await caches.open('something-else');
    await navigator.serviceWorker.register('service-worker.js');
  });
  await expect.poll(() => page.evaluate(async () =>
    [(await navigator.serviceWorker.getRegistrations()).length, await caches.keys()]).catch(() => null)).toEqual([0, ['something-else']]);
});
