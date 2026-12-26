import { test, expect, Page } from '@playwright/test';

// A small, upright picture from someone's own files.
test.use({ storageState: { cookies: [], origins: [] } });
const picture = async (page: Page, w: number, h: number) => ({ name: 'lotus.png', mimeType: 'image/png', buffer: Buffer.from(await page.evaluate(([w, h]) => {
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h }), x = c.getContext('2d')!;
  x.fillStyle = '#dfe8d0'; x.fillRect(0, 0, w, h); x.fillStyle = '#a33'; x.fillRect(0, h * 0.94, w * 0.3, h * 0.03);
  return c.toDataURL('image/png').split(',')[1];
}, [w, h]), 'base64') });
const part = (page: Page, i: number) => page.locator('.part').nth(i);
async function start(page: Page, w = 369, h = 542) {
  await page.goto('/editor.html');
  await page.setInputFiles('#picture-file', await picture(page, w, h));
  await page.fill('#simple-text', 'Look at the buds along the top of it.\n\nNow the whole flower is open.\n\nThe painter signed it in the corner.');
  await page.click('#simple-add');
  await expect(page.locator('.part')).toHaveCount(3);
}
async function pointAt(page: Page, i: number, x: number, y: number) {
  await part(page, i).locator('.p-point').click();
  const b = (await page.locator('#artwork-stage').boundingBox())!;
  await page.mouse.click(b.x + b.width * x, b.y + b.height * y);
  await expect(part(page, i).locator('.p-done')).toHaveText('Done, try it');
}

test('subtitles go to the top while they would cover what is highlighted', async ({ page, context }) => {
  await start(page);
  await pointAt(page, 0, 0.5, 0.06);
  await pointAt(page, 2, 0.08, 0.95);
  await part(page, 2).locator('.p-point').click(); // stop pointing
  await page.waitForTimeout(500);
  const clips = await page.evaluate(() => JSON.parse(localStorage.getItem('emuse_audioguide_autosave')!).timing.clips);
  const middle = (i: number) => (clips[i].start + clips[i].end) / 2 + 0.3;
  await part(page, 2).locator('.p-text').focus();
  await expect(page.locator('#subtitle-preview')).toHaveClass(/on-top/);

  await page.click('#publish');
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#publish-html')]);
  const path = test.info().outputPath('guide.html');
  await file.saveAs(path);
  for (const [width, height] of [[375, 812], [1280, 800], [812, 375]]) {
    const visitor = await context.newPage();
    await visitor.setViewportSize({ width, height });
    await visitor.goto('file://' + path);
    await visitor.waitForFunction(() => (document.querySelector('#artwork-image-bg') as HTMLImageElement).naturalWidth > 0);
    for (const i of [0, 2]) {
      const covered = await visitor.evaluate(async (t) => {
        (window as any).player.seek(t);
        await new Promise((r) => setTimeout(r, 500));
        const s = document.querySelector('#subtitle-container')!.getBoundingClientRect(), box = document.querySelector('#image-container')!.getBoundingClientRect();
        const c = [...document.querySelectorAll('#annotation-layer ellipse')].find((e) => e.getAttribute('stroke'))!.getBoundingClientRect();
        const overlap = (top: number, bottom: number) => Math.max(0, Math.min(bottom, c.bottom) - Math.max(top, c.top)), shown = s.height > 0 && s.top >= box.top && s.bottom <= box.bottom;
        return { shown, here: overlap(s.top, s.bottom), other: overlap(box.top + box.bottom - s.bottom, box.top + box.bottom - s.top) };
      }, middle(i));
      expect(covered.shown, `${width} part ${i + 1}`).toBe(true);
      expect(covered.here, `${width} part ${i + 1}`).toBeLessThanOrEqual(covered.other + 30);
      if (height > 700) expect(covered.here, `${width} part ${i + 1}`).toBe(0);
    }
    await visitor.close();
  }
});

test('subtitles stay at the bottom when nothing is highlighted there', async ({ page }) => {
  await start(page);
  await part(page, 1).locator('.p-text').focus();
  await expect(page.locator('#subtitle-preview')).toBeVisible();
  await expect(page.locator('#subtitle-preview')).not.toHaveClass(/on-top/);
  await pointAt(page, 1, 0.5, 0.1);
  await part(page, 1).locator('.p-point').click();
  await expect(page.locator('#subtitle-preview')).not.toHaveClass(/on-top/);
});

test('going too close to a small picture is pointed out', async ({ page }) => {
  await start(page);
  await pointAt(page, 1, 0.5, 0.5);
  const soft = part(page, 1).locator('.p-soft');
  await expect(soft).toBeHidden(); // as close as it starts is still fine
  await part(page, 1).locator('.p-zoom').fill('5');
  await expect(soft).toContainText('only 369 × 542 pixels');
  await part(page, 1).locator('.p-zoom').fill('1.5');
  await expect(soft).toBeHidden();
});

test('a large picture can be shown from close up without a warning', async ({ page }) => {
  await start(page, 1600, 2400);
  await pointAt(page, 1, 0.5, 0.5);
  await part(page, 1).locator('.p-zoom').fill('5');
  await expect(part(page, 1).locator('.p-soft')).toBeHidden();
});

test('a deleted part comes back with what it points at, and the label says so', async ({ page }) => {
  await start(page);
  await pointAt(page, 1, 0.3, 0.3);
  await part(page, 1).locator('.p-point').click();
  await part(page, 1).locator('.p-del').click();
  await expect(page.locator('.part')).toHaveCount(2);
  await page.locator('#toast button').click();
  await expect(page.locator('.part')).toHaveCount(3);
  await expect(part(page, 1).locator('.p-point')).toHaveText('✓ Points at it');
});

test('while a part plays, a click on the picture changes nothing, and the next part keeps the last one', async ({ page }) => {
  await start(page);
  const keys = () => page.evaluate(() => JSON.parse(localStorage.getItem('emuse_audioguide_autosave')!).annotations[0].keyframes.filter((k: any) => k.type === 'circle').map((k: any) => [k.x, k.y].map(Math.round).join()));
  await pointAt(page, 1, 0.3, 0.3);
  await part(page, 1).locator('.p-done').click();
  const b = (await page.locator('#artwork-stage').boundingBox())!;
  await page.mouse.click(b.x + b.width * 0.7, b.y + b.height * 0.7);
  await pointAt(page, 2, 0.6, 0.6);
  await page.waitForTimeout(500);
  expect((await keys()).slice(0, 2)).toEqual(['30,30', '30,30']);
});
