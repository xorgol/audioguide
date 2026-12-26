import { test, expect } from '@playwright/test';

test.describe('Audioguide Functional Tests', () => {
  test.beforeEach(async ({ page }) => {
    page.on('console', msg => console.log(`BROWSER CONSOLE: ${msg.text()}`));
    page.on('pageerror', err => console.log(`BROWSER ERROR: ${err.message}`));
    await page.goto('/player.html');
  });

  test('should display the correct metadata', async ({ page }) => {
    await expect(page.locator('#artwork-title')).toHaveText('Il Giardino Ducale');
    await expect(page.locator('#artwork-artist')).toContainText('Guido Carmignani');
  });

  test('should load the artwork image', async ({ page }) => {
    const image = page.locator('#artwork-image-bg');
    await expect(image).toBeVisible();
    await expect(image).toHaveAttribute('src', 'carmignano.png');
  });

  test('clicking a word should seek the audio player', async ({ page }) => {
    // Wait for player to be ready
    await page.waitForFunction(() => (window as any).player?.audio);
    
    // Switch to Transcript mode
    await page.click('#toggle-display');
    
    // Select a word further in the text (e.g. index 10) to make the jump obvious
    const word = page.locator('.word').nth(10);
    await expect(word).toBeVisible();
    
    const startTime = await word.evaluate((el) => parseFloat(el.getAttribute('data-start') || '0'));
    expect(startTime).toBeGreaterThan(1); // Ensure we are not at the very beginning
    
    // Trigger click via evaluate to be sure it hits the DOM element directly
    await word.evaluate((el) => (el as HTMLElement).click());
    
    // Wait for the player time to update to near the start time
    await page.waitForFunction((expected) => {
      const p = (window as any).player;
      return p && Math.abs(p.currentTime - expected) < 0.5;
    }, startTime, { timeout: 15000 });

    const currentTime = await page.evaluate(() => (window as any).player.currentTime);
    expect(currentTime).toBeCloseTo(startTime, 0);
  });

  test('each demo language has its own narration and transcript', async ({ page }) => {
    const first = page.locator('.word').first();
    for (const [lang, word, file] of [['en', 'Hello!', 'demo-en.mp3'], ['fr', 'Bonjour\u00a0!', 'demo-fr.mp3'], ['it', 'Ciao!', 'demo.mp3']]) {
      await page.selectOption('#lang-select', lang);
      await expect(first).toHaveText(word);
      expect(await page.evaluate(() => (window as any).player.audio.src.split('/').pop())).toBe(file);
      await expect.poll(() => page.evaluate(() => (window as any).player.duration)).toBeGreaterThan(100);
    }
  });

  test('should trigger annotations and zooming', async ({ page }) => {
    await page.waitForFunction(() => (window as any).player?.audio);
    await page.waitForFunction(() => (window as any).annotations && (window as any).annotations.length > 0);

    await page.evaluate(() => {
      (window as any).player.seek(20);
      (window as any).player.play();
    });

    // Check SVG layer content - at 20s the demo zooms in on the vase inside a circle
    await page.waitForFunction(() => document.getElementById('annotation-layer').innerHTML !== '', { timeout: 15000 });
    
    const annotation = page.locator('#annotation-layer > ellipse').first();
    await expect(annotation).toBeVisible({ timeout: 15000 });

    const transform = await page.locator('#artwork-image-bg').evaluate((el) => window.getComputedStyle(el).transform);
    expect(transform).not.toBe('none');
  });
});
