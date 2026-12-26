import { test, expect, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.use({ storageState: { cookies: [], origins: [] } });
const saved = async (page: Page) => { await page.waitForTimeout(450); return page.evaluate(() => JSON.parse(localStorage.getItem('emuse_audioguide_autosave')!)); };
const part = (page: Page, i: number) => page.locator('.part').nth(i);
const tap = async (page: Page, x: number, y: number) => { const b = (await page.locator('#artwork-stage').boundingBox())!; await page.mouse.click(b.x + (b.width * x) / 100, b.y + (b.height * y) / 100); };
async function start(page: Page) {
  await page.goto('/editor.html');
  await page.setInputFiles('#picture-file', 'carmignano.png');
  await expect(page.locator('#artwork-image-bg')).toBeVisible();
  await page.fill('#simple-text', 'This is the palace garden.\n\nCompare the closed bud with the open one.\n\nNow you can go on.');
  await page.click('#simple-add');
  await expect(page.locator('.part')).toHaveCount(3);
}
async function two(page: Page, first = [20, 30], second = [80, 70]) {
  const p = part(page, 1);
  await p.locator('.p-point').click();
  await tap(page, first[0], first[1]);
  await p.locator('.p-more').click();
  await expect(page.locator('#point-banner')).toContainText('second spot');
  await tap(page, second[0], second[1]);
  return p;
}
const pairs = (p: any) => p.annotations[0].keyframes.filter((k: any) => k.also).map((k: any) => [k.x, k.y, k.also.x, k.also.y].map(Math.round));

test('a part points at two spots, and both are in view on every screen', async ({ page, context }) => {
  await start(page);
  const p = await two(page);
  await expect(page.locator('#annotation-layer > ellipse')).toHaveCount(2);
  expect((await new AxeBuilder({ page }).include('.part').analyze()).violations).toEqual([]);
  await p.locator('.p-zoom').fill('5'); // closer than both fit
  await p.locator('.p-point').click();
  await expect(p.locator('.p-point')).toHaveText('✓ Points at two spots');
  const project = await saved(page), clip = project.timing.clips[1];
  expect(pairs(project)).toEqual([[20, 30, 80, 70], [20, 30, 80, 70]]);

  await page.click('#publish');
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#publish-html')]);
  const path = test.info().outputPath('guide.html');
  await file.saveAs(path);
  for (const [width, height] of [[375, 812], [1280, 800]]) {
    const visitor = await context.newPage();
    await visitor.setViewportSize({ width, height });
    await visitor.goto('file://' + path);
    await visitor.waitForFunction(() => (document.querySelector('#artwork-image-bg') as HTMLImageElement).naturalWidth > 0);
    const seen = (t: number) => visitor.evaluate(async (at) => {
      (window as any).player.seek(at);
      await new Promise((r) => setTimeout(r, 500));
      const box = document.querySelector('#image-container')!.getBoundingClientRect();
      return { lit: document.querySelectorAll('#fg-clip ellipse').length, inside: [...document.querySelectorAll('#annotation-layer > ellipse')].map((e) => { const r = e.getBoundingClientRect(); return r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1; }) };
    }, t);
    expect(await seen(clip.end - 0.3), `${width}`).toEqual({ lit: 2, inside: [true, true] });
    expect((await seen(0.2)).inside).toEqual([]);
    await visitor.close();
  }
});

test('two spots that are close together are shown from closer than two that are far apart', async ({ page }) => {
  await start(page);
  const zoom = () => page.evaluate(() => +(document.querySelector('#artwork-image-bg') as HTMLElement).style.transform.match(/scale\(([\d.]+)/)![1]);
  let p = await two(page, [20, 50], [80, 50]);
  await p.locator('.p-zoom').fill('4');
  await p.locator('.p-point').click();
  await part(page, 1).locator('.p-text').focus();
  const far = await zoom();
  await p.locator('.p-point').click();
  await p.locator('.p-spot1').click();
  await tap(page, 30, 50);
  await p.locator('.p-size').fill('5');
  await p.locator('.p-spot0').click();
  await p.locator('.p-size').fill('5');
  await p.locator('.p-point').click();
  expect(await zoom()).toBeGreaterThan(far + 0.5);
});

test('each spot is changed or removed on its own, and undo brings it back', async ({ page }) => {
  await start(page);
  const p = await two(page);
  await expect(p.locator('.p-spot1')).toHaveAttribute('aria-pressed', 'true');
  await tap(page, 70, 60); // moves the second
  await p.locator('.p-spot0').click();
  await tap(page, 25, 35); // and now the first
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#point-said')).toContainText('First spot: 27%');
  expect(pairs(await saved(page))[0]).toEqual([27, 35, 70, 60]);
  await p.locator('.p-look').selectOption('box blur');
  let key = (await saved(page)).annotations[0].keyframes.find((k: any) => k.also);
  expect([key.type, key.effect, key.also.type, key.points.length, key.also.points.length]).toEqual(['polygon', 'blur', 'polygon', 4, 4]);
  await p.locator('.p-look').selectOption('circle none');
  await p.locator('.p-drop').click(); // the first goes, the second stays
  let project = await saved(page);
  expect(pairs(project)).toEqual([]);
  expect(Math.round(project.annotations[0].keyframes.find((k: any) => k.type === 'circle').x)).toBe(70);
  await expect(p.locator('.p-more')).toBeFocused();
  await p.locator('.p-point').click();
  await page.keyboard.press('ControlOrMeta+z'); // with the button still in focus
  await expect(part(page, 1).locator('.p-point')).toHaveText('✓ Points at two spots');
  // Open again: both are there
  await part(page, 1).locator('.p-point').click();
  await expect(part(page, 1).locator('.p-spot1')).toBeVisible();
  await part(page, 1).locator('.p-look').selectOption('none none');
  await expect(part(page, 1).locator('.p-spot1')).toBeHidden();
  await expect(part(page, 1).locator('.p-more')).toBeHidden();
});

test('the second spot can be placed from the keyboard, or not after all', async ({ page }) => {
  await start(page);
  const p = part(page, 1);
  await p.locator('.p-point').click();
  await tap(page, 30, 30);
  await p.locator('.p-more').click();
  await p.locator('.p-more').click();
  await tap(page, 40, 40);
  expect(pairs(await saved(page))).toEqual([]);
  await p.locator('.p-more').click();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#point-said')).toContainText('Second spot: 60% from the left, 42%');
  await page.keyboard.press('Enter');
  expect(pairs(await saved(page))[0]).toEqual([40, 40, 60, 42]);
});

test('both spots go along when the part moves, and the advanced view knows them', async ({ page }) => {
  await start(page);
  const p = await two(page);
  await p.locator('.p-point').click();
  await part(page, 1).locator('.p-up').click();
  await expect(part(page, 0).locator('.p-point')).toHaveText('✓ Points at two spots');
  await expect(part(page, 1).locator('.p-point')).toHaveText('Point at it');
  await page.reload();
  await expect(part(page, 0).locator('.p-point')).toHaveText('✓ Points at two spots');
  await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /advanced/i.test(x.textContent!)); b!.click(); });
  const remove = page.locator('#keyframe-list button', { hasText: 'Remove second spot' });
  const count = await remove.count();
  expect(count).toBeGreaterThan(1);
  await remove.first().click();
  await expect(remove).toHaveCount(count - 1);
});

test('undo works while pointing', async ({ page }) => {
  await start(page);
  await two(page);
  await page.waitForTimeout(450);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(part(page, 1).locator('.p-point')).toHaveText('✓ Points at it');
  await expect(page.locator('#point-banner')).toBeHidden();
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(part(page, 1).locator('.p-point')).toHaveText('✓ Points at two spots');
});
