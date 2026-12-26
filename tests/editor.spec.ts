import { test, expect } from '@playwright/test';

test.describe('Annotation Editor Functional Tests', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/editor.html');
  });

  test('should load the artwork and player', async ({ page }) => {
    await page.click('#load-default-json');
    const artwork = page.locator('#artwork-image-bg');
    await expect(artwork).toBeVisible();
    await page.waitForFunction(() => (window as any).player?.audio);
  });

  test('adding a keyframe should update the list', async ({ page }) => {
    const addButton = page.locator('#add-keyframe');
    await addButton.click();
    
    const keyframeItem = page.locator('.keyframe-item');
    await expect(keyframeItem).toHaveCount(1);
  });

  test('exporting should trigger a download', async ({ page }) => {
    await page.locator('#add-keyframe').click();

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-json').click(),
    ]);

    expect(download.suggestedFilename()).toBe('annotations.json');
  });

  test('should support copy, cut, paste keyframes and simultaneous layers', async ({ page }) => {
    await page.locator('#add-keyframe').click();
    await page.locator('#copy-kf').click();
    await page.locator('#paste-kf').click();
    await expect(page.locator('.keyframe-item')).toHaveCount(2);

    await page.locator('#cut-kf').click();
    await expect(page.locator('.keyframe-item')).toHaveCount(1);

    await page.locator('#add-anno-layer').click();
    await page.locator('#add-keyframe').click();
    await expect(page.locator('#anno-layer-select option')).toHaveCount(2);
  });

  test('should add media, text, and voice synth cues to multitrack timeline and export project', async ({ page }) => {
    await page.click('.tab-btn[data-tab="media"]');
    await page.click('#add-media-3d');
    await page.click('.tab-btn[data-tab="text"]');
    await page.click('#add-text-cue');
    await page.click('.tab-btn[data-tab="audio"]');
    await page.fill('#tts-text', 'Welcome to the garden');
    await page.click('#tts-add');

    await expect(page.locator('#tl-lanes .tl-lane')).toHaveCount(5);

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-project').click(),
    ]);
    expect(download.suggestedFilename()).toBe('audioguide.json');
  });
});

test('an empty project shows no painting, and a picture that fails to load says so', async ({ page }) => {
  await page.route('https://example.com/**', (r) => r.request().url().endsWith('good.png')
    ? r.fulfill({ path: 'carmignano.png' }) : r.fulfill({ contentType: 'text/html', body: '<p>A page</p>' }));
  await page.goto('/editor.html');
  await expect(page.locator('#artwork-image-bg')).toBeHidden();
  await expect(page.locator('#empty-hint')).toBeVisible();
  await page.click('.tab-btn[data-tab="media"]');
  await page.click('#add-media-img');
  const src = page.locator('.c-src'), banner = page.locator('#media-error-banner');
  await src.fill('https://example.com/page');
  await expect(banner).toContainText('This picture did not load');
  await expect(page.locator('#empty-hint')).toBeHidden();
  await page.locator('.c-end').fill('20'); // still there after an unrelated change
  await page.waitForTimeout(200);
  await expect(banner).toBeVisible();
  await src.fill('https://example.com/good.png');
  await expect(banner).toBeHidden();
  await expect(page.locator('#artwork-image-bg')).toBeVisible();
});

test('a published page carries only its own pictures', async ({ page }) => {
  await page.goto('/editor.html');
  await page.setInputFiles('#import-file', { name: 'p.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
    metadata: { title: 'Solo', language: 'en' }, audioTracks: [{ src: 'silence:10' }],
    mediaCues: [{ type: 'image', src: 'https://example.com/a.png', start: 0, end: 5 }], annotations: [],
  })) });
  await expect(page.locator('#meta-title')).toHaveValue('Solo');
  const [file] = await Promise.all([page.waitForEvent('download'), (async () => { await page.click('#publish'); await page.click('#publish-html'); })()]);
  const html = require('fs').readFileSync(await file.path(), 'utf8');
  expect(html).toContain('https://example.com/a.png');
  expect(html).not.toContain('data:image');
  expect(html.length).toBeLessThan(150000);
});
