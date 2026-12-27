import { test, expect, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.use({ storageState: { cookies: [], origins: [] } });
const saved = async (page: Page) => { await page.waitForTimeout(450); return page.evaluate(() => JSON.parse(localStorage.getItem('emuse_audioguide_autosave')!)); };
const size = (page: Page) => page.evaluate(() => { const i = document.querySelector('#artwork-image-bg') as HTMLImageElement; return [i.naturalWidth, i.naturalHeight]; });
async function start(page: Page) {
  await page.goto('/editor.html');
  await page.setInputFiles('#picture-file', 'carmignano.png');
  await page.fill('#simple-text', 'This is the palace garden.\n\nLook at the tower on the right.');
  await page.click('#simple-add');
  await expect(page.locator('.part')).toHaveCount(2);
  await expect.poll(async () => (await size(page))[0]).toBeGreaterThan(0);
}
async function point(page: Page, i: number, x: number, y: number) {
  await page.locator('.part').nth(i).locator('.p-point').click();
  const b = (await page.locator('#artwork-stage').boundingBox())!;
  await page.mouse.click(b.x + b.width * x, b.y + b.height * y);
  await page.locator('.part').nth(i).locator('.p-done').click();
}
const spot = (p: any) => p.annotations[0].keyframes.find((k: any) => k.type === 'circle');

test('a picture is cropped with the sliders, and what was pointed at stays in place', async ({ page }) => {
  await start(page);
  await point(page, 1, 0.75, 0.5);
  const before = spot(await saved(page)), [w, h] = await size(page);
  await page.click('#pic-crop-0');
  await expect(page.locator('#crop-dialog')).toBeVisible();
  await expect(page.locator('.crop-ok')).toBeDisabled();
  expect((await new AxeBuilder({ page }).include('#crop-dialog').analyze()).violations).toEqual([]);
  await page.getByLabel('Cut from the left').fill('50');
  await page.getByLabel('Cut from the bottom').focus();
  for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowRight');
  await page.click('.crop-ok');
  await expect(page.locator('#toast')).toContainText('Picture cropped.');
  await expect.poll(() => size(page)).toEqual([Math.round(w * 0.5), Math.round(h * 0.9)]);
  const after = spot(await saved(page));
  expect(after.x).toBeCloseTo((before.x - 50) * 2, 0);
  expect(after.y).toBeCloseTo(before.y / 0.9, 0);
  expect(after.radius).toBeCloseTo(before.radius / Math.sqrt(0.45), 0);
  await page.locator('#toast button').click();
  await expect.poll(() => size(page)).toEqual([w, h]);
  expect(spot(await saved(page))).toMatchObject(before);
});

test('a picture is cropped by dragging, and a part that lost its spot is named', async ({ page }) => {
  await start(page);
  await point(page, 1, 0.9, 0.5);
  const [w, h] = await size(page);
  await page.click('#pic-crop-0');
  const b = (await page.locator('.crop-frame').boundingBox())!;
  await page.mouse.move(b.x + b.width - 3, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.6, b.y + b.height / 2, { steps: 5 });
  await page.mouse.up();
  await page.click('.crop-ok');
  await expect(page.locator('#toast')).toContainText('Part 2 pointed at something that was cut off');
  await expect.poll(async () => Math.abs((await size(page))[0] / w - 0.6)).toBeLessThan(0.01);
  expect((await size(page))[1]).toBe(h);
  await page.click('#pic-crop-0'); // changing one's mind
  await expect(page.locator('#crop-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#crop-dialog')).toBeHidden();
  await expect(page.locator('#pic-crop-0')).toBeFocused();
});
