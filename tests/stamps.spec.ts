import { test, expect } from '@playwright/test';
const { stale } = require('../stamp.js');

test('the pages ask for the scripts as they are now (otherwise run: npm run stamp)', () => {
  expect(Object.keys(stale())).toEqual([]);
});

test.describe(() => {
test.use({ storageState: { cookies: [], origins: [] } });
test('a guide is built from fresh files, not from what the browser kept', async ({ page }) => {
  await page.goto('/editor.html');
  await page.click('#example-garden');
  const asked: string[] = [];
  page.on('request', (r) => { if (/player\.(html|js)$/.test(r.url())) asked.push(`${r.url().split('/').pop()} ${r.headers()['cache-control'] || ''}`); });
  await page.click('#publish');
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#publish-html')]);
  const path = test.info().outputPath('guide.html');
  await file.saveAs(path);
  expect(asked.map((a) => a.split(' ')[0]).sort()).toEqual(['player.html', 'player.js']);
  await page.goto('file://' + path);
  await expect(page.locator('.em-play')).toBeVisible();
  expect(await page.content()).not.toContain('player.js?v=');
});
});
