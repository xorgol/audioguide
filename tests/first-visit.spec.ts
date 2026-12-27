import { test, expect, Page } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] } });

const keyframes = (page: Page) => page.locator('#tl-lanes .tl-kf').count();

test('the first visit starts with a simple, empty guide, and the examples are one click away', async ({ page }) => {
  await page.goto('/editor.html');
  await expect(page.locator('#path [aria-current]')).toHaveText('Picture');
  await expect(page.locator('#empty-hint')).toBeVisible();
  for (const hidden of ['#timeline-pane', '.tabs', '#tab-annotate']) await expect(page.locator(hidden)).toBeHidden();
  await page.click('#example-garden');
  await expect.poll(() => keyframes(page)).toBeGreaterThan(20);
  await expect(page.locator('#examples')).toBeHidden();
  await page.click('#view-toggle');
  const rows = page.locator('#tl-labels-rows .tl-label');
  for (let i = 0; i < 4; i++) {
    await expect(rows.nth(i)).toContainText(['Script', 'Inquadratura e fuoco', 'Seconda annotazione', 'Linea'][i]);
    await expect(rows.nth(i)).toBeInViewport({ ratio: 1 });
  }
  await page.waitForTimeout(500);
  await page.reload(); // the view and the guide are remembered
  await expect(page.locator('#timeline-pane')).toBeVisible();
  await expect.poll(() => keyframes(page)).toBeGreaterThan(20);
});

test('an untouched project of an earlier version gives way to the start, saved work does not', async ({ page }) => {
  await page.goto('/editor.html');
  await page.click('#view-toggle');
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    localStorage.removeItem('emuse_audioguide_blank');
    const blank = JSON.parse(localStorage.getItem('emuse_audioguide_autosave')!);
    blank.audioTracks[0].src = 'demo.mp3';
    Object.assign(blank.metadata, { title: 'Il Giardino Ducale', artist: 'Guido Carmignani' });
    // Set after the page's own save on the way out.
    window.addEventListener('pagehide', () => localStorage.setItem('emuse_audioguide_autosave', JSON.stringify(blank)));
  });
  await page.reload();
  await page.waitForTimeout(500);
  await expect(page.locator('#meta-title')).toHaveValue('');

  await page.evaluate(() => localStorage.removeItem('emuse_audioguide_blank'));
  await page.click('#add-keyframe');
  await page.waitForTimeout(600);
  await page.reload();
  await expect.poll(() => keyframes(page)).toBe(1);
});

test('the leftover service worker cleans up after itself', async ({ page }) => {
  await page.goto('/player.html');
  await page.evaluate(async () => {
    const old = await caches.open('pwa-cache');
    await old.put('/demo.mp3', new Response('old narration'));
    await caches.open('something-else');
    await navigator.serviceWorker.register('service-worker.js');
  });
  await expect.poll(() => page.evaluate(async () =>
    [(await navigator.serviceWorker.getRegistrations()).length, await caches.keys()]).catch(() => null)).toEqual([0, ['something-else']]);
});
