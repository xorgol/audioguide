import { test, expect, devices } from '@playwright/test';

const { defaultBrowserType, ...phone } = devices['Pixel 7'];
const project = {
  version: 1,
  metadata: { title: 'Guida è bella', artist: 'A', language: 'it', description: '' },
  audioTracks: [{ id: 'm', name: 'Main', src: 'silence:12', start: 0, volume: 1 }],
  mediaCues: [{ id: 'p', type: 'image', label: 'Art', src: 'carmignano.png', start: 0, end: 30 }],
  textCues: [{ id: 't', text: 'Label', start: 8, end: 9 }],
  annotations: [{ name: 'L', keyframes: [{ time: 2, x: 50, y: 50, zoom: 2, type: 'circle', effect: 'none', points: [] }] }],
};
const importIt = async (page: any, data: unknown = project) => {
  await page.goto('/editor.html');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('emuse_audioguide_autosave'))).not.toBeNull();
  await page.setInputFiles('#import-file', { name: 'p.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
  await expect(page.locator('#meta-title')).toHaveValue('Guida è bella');
};

test.describe('on a phone', () => {
  test.use(phone);

  test('the picture is large, every tab is in reach and the timeline folds away', async ({ page }) => {
    await importIt(page);
    const height = page.viewportSize()!.height;
    expect((await page.locator('#viewport-container').boundingBox())!.height).toBeGreaterThan(height * 0.35);
    expect((await page.locator('#control-pane').boundingBox())!.height).toBeGreaterThan(height * 0.4);
    await expect(page.locator('#timeline-body')).toBeHidden();
    for (const tab of ['info', 'script', 'media', 'audio', 'text', 'annotate']) {
      await page.tap(`.tab-btn[data-tab="${tab}"]`);
      await expect(page.locator(`#tab-${tab}`)).toBeVisible();
      // What the tab holds is at the top, with nothing over it but the tabs.
      const panel = (await page.locator(`#tab-${tab}`).boundingBox())!, pane = (await page.locator('#control-pane').boundingBox())!;
      expect(panel.y - pane.y).toBeLessThan(20);
      await page.locator('#control-pane').evaluate((el) => el.scrollTo(0, 1e6));
      await expect(page.locator('.tab-btn').first()).toBeInViewport({ ratio: 1 });
      // Nothing sticks out sideways, and nothing ends up under the tabs.
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      const last = (await page.locator('#export-json').boundingBox())!, bar = (await page.locator('.tabs').boundingBox())!;
      expect(last.y + last.height).toBeLessThanOrEqual(bar.y);
    }
    await page.tap('#tl-toggle');
    await expect(page.locator('.tl-clip').first()).toBeInViewport();
    await expect(page.locator('#tl-toggle')).toHaveAttribute('aria-expanded', 'true');
  });

  test('tapping the picture places the marker, and the language steps fit', async ({ page }) => {
    await importIt(page);
    await expect(page.locator('#artwork-image-bg')).toBeVisible();
    const box = (await page.locator('#artwork-image-bg').boundingBox())!;
    const x = page.locator('.keyframe-item input').nth(2), before = await x.inputValue();
    await page.touchscreen.tap(box.x + box.width * 0.45, box.y + box.height * 0.55);
    await expect(x).not.toHaveValue(before);
    await page.tap('#lang-add');
    await expect(page.locator('.tabs')).toBeHidden();
    await page.locator('[name="tr-lang"][value="en"]').check();
    await page.locator('#tr-start').scrollIntoViewIfNeeded();
    await expect(page.locator('#tr-start')).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });

  test('Export Project opens the share sheet with the file', async ({ page }) => {
    await page.addInitScript(() => {
      (navigator as any).canShare = () => true;
      (navigator as any).share = async (d: any) => { (window as any).shared = [d.files[0].name, JSON.parse(await d.files[0].text()).metadata.title]; };
    });
    await importIt(page);
    await page.tap('#export-project');
    await expect.poll(() => page.evaluate(() => (window as any).shared)).toEqual(['audioguide.json', 'Guida è bella']);
  });
});

test.describe('edit link', () => {
  test('continues the project in another browser, and never silently replaces work', async ({ page, context, browser }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await importIt(page);
    page.once('dialog', (d) => d.accept());
    await page.click('#edit-link');
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('#edit=');
    const link = await page.evaluate(() => navigator.clipboard.readText());
    expect(link.length).toBeLessThan(1500);

    const other = await (await browser.newContext({ storageState: undefined })).newPage(); // first visit: no question asked
    other.on('dialog', () => { throw new Error('unexpected question'); });
    await other.goto(link);
    await expect(other.locator('#meta-title')).toHaveValue('Guida è bella');
    await expect(other).toHaveURL(/editor\.html$/);
    await other.fill('#simple-title', 'Mine');
    await other.waitForTimeout(500);
    await other.reload();
    await expect(other.locator('#meta-title')).toHaveValue('Mine');

    other.removeAllListeners('dialog');
    other.on('dialog', (d) => d.dismiss());
    await other.goto(link); // same page: only the part after # changes
    await other.waitForTimeout(500);
    await expect(other.locator('#meta-title')).toHaveValue('Mine');
    other.removeAllListeners('dialog');
    other.on('dialog', (d) => d.accept());
    await other.goto(link);
    await expect(other.locator('#meta-title')).toHaveValue('Guida è bella');
    await other.click('#undo-action');
    await expect(other.locator('#meta-title')).toHaveValue('Mine');
    await other.context().close();
  });

  test('a project with files from this device asks for the project file, and a broken link says so', async ({ page }) => {
    const asked: string[] = [];
    page.on('dialog', (d) => { asked.push(d.message()); d.accept(); });
    await importIt(page, { ...project, mediaCues: [{ ...project.mediaCues[0], src: 'data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=' }] });
    await page.click('#edit-link');
    await expect.poll(() => asked.at(-1)).toContain('Use Export Project instead');
    await page.goto('/editor.html#edit=abc');
    await expect.poll(() => asked.at(-1)).toContain('damaged');
    await expect(page.locator('#meta-title')).toHaveValue('Guida è bella');
  });
});
