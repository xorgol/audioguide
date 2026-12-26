import { test, expect, Page } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] } });
const saved = async (page: Page) => { await page.waitForTimeout(450); return page.evaluate(() => JSON.parse(localStorage.getItem('emuse_audioguide_autosave')!)); };
const part = (page: Page, i: number) => page.locator('.part').nth(i);
async function start(page: Page) {
  await page.goto('/editor.html');
  await page.setInputFiles('#picture-file', 'carmignano.png');
  await expect(page.locator('#artwork-image-bg')).toBeVisible();
  await page.fill('#simple-text', 'This is the palace garden.\n\nLook at the letters along the bottom.\n\nNow you can go on.');
  await page.click('#simple-add');
  await expect(page.locator('.part')).toHaveCount(3);
}
async function drag(page: Page, from: number[], to: number[]) {
  const b = (await page.locator('#artwork-stage').boundingBox())!, at = ([x, y]: number[]) => [b.x + (b.width * x) / 100, b.y + (b.height * y) / 100] as const;
  await page.mouse.move(...at(from));
  await page.mouse.down();
  await page.mouse.move(...at([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]), { steps: 4 });
  await page.mouse.move(...at(to), { steps: 4 });
  await page.mouse.up();
}
const boxes = (p: any) => p.annotations[0].keyframes.filter((k: any) => k.type === 'polygon');
const sides = (k: any) => [k.points[0].x, k.points[0].y, k.points[2].x, k.points[2].y];
const close = (got: number[], want: number[], by = 0.6) => got.forEach((v, i) => expect(Math.abs(v - want[i]), `${got} / ${want}`).toBeLessThan(by));

test('a box is drawn from corner to corner, in any direction, and shown whole to visitors', async ({ page, context }) => {
  await start(page);
  await part(page, 1).locator('.p-point').click();
  await part(page, 1).locator('.p-look').selectOption('box blur');
  await expect(page.locator('#point-banner')).toContainText('corner to corner');
  await drag(page, [90, 86], [10, 78]);
  const project = await saved(page), drawn = boxes(project);
  expect(drawn).toHaveLength(2);
  close(sides(drawn[0]), [10, 78, 90, 86]);
  expect(drawn[0]).toMatchObject({ effect: 'blur', zoom: 1.1 }); // not closer: the ends would be cut off
  expect(drawn[0]).not.toHaveProperty('w');

  await page.click('#publish');
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#publish-html')]);
  const path = test.info().outputPath('guide.html');
  await file.saveAs(path);
  const visitor = await context.newPage();
  await visitor.setViewportSize({ width: 375, height: 812 });
  await visitor.goto('file://' + path);
  const outline = await visitor.evaluate(async (t) => {
    (window as any).player.seek(t);
    await new Promise((r) => setTimeout(r, 500));
    const p = [...document.querySelectorAll('polygon')].find((x) => x.getAttribute('stroke'))!, r = p.getBoundingClientRect();
    return [r.left, r.right];
  }, project.timing.clips[1].end - 0.3);
  expect(outline[0]).toBeGreaterThanOrEqual(0);
  expect(outline[1]).toBeLessThanOrEqual(375);
});

test('a box can be moved, resized and opened again without a warning', async ({ page }) => {
  page.on('dialog', (d) => { throw new Error('unexpected question: ' + d.message()); });
  await start(page);
  const p = part(page, 1);
  await p.locator('.p-point').click();
  await expect(p.locator('.p-w')).toBeHidden();
  await p.locator('.p-look').selectOption('box none');
  await drag(page, [30, 40], [50, 50]);
  await expect(p.locator('.p-size')).toBeHidden();
  await p.locator('.p-w').fill('40');
  await p.locator('.p-done').click();
  await page.evaluate(() => (window as any).player?.pause());
  await p.locator('.p-point').click();
  await expect(p.locator('.p-look')).toHaveValue('box none');
  await expect(p.locator('.p-w')).toHaveValue('40');
  close(sides(boxes(await saved(page))[0]), [20, 40, 60, 50]);
  const b = (await page.locator('#artwork-stage').boundingBox())!;
  await page.mouse.click(b.x + b.width * 0.98, b.y + b.height * 0.5); // too near the edge: it stays inside
  close(sides(boxes(await saved(page))[0]), [60, 45, 100, 55]);
  await page.click('#undo-action');
  close(sides(boxes(await saved(page))[0]), [20, 40, 60, 50]);
});

test('a box works from the keyboard', async ({ page }) => {
  await start(page);
  const p = part(page, 1);
  await p.locator('.p-point').click();
  await p.locator('.p-look').selectOption('box none');
  await page.locator('#viewport-container').focus();
  await page.keyboard.press('ArrowDown'); // the first key puts it in the middle
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('+');
  await expect(page.locator('#point-said')).toHaveText('50% from the left, 60% from the top, 33% wide, 13% high');
  await page.keyboard.press('Enter');
  close(sides(boxes(await saved(page))[0]), [33.5, 53.4, 66.5, 66.6]);
});

test('a circle can become a box and a circle again, and the box stays put when the view leaves', async ({ page }) => {
  await start(page);
  const p = part(page, 1);
  await p.locator('.p-point').click();
  const b = (await page.locator('#artwork-stage').boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  const radius = +(await p.locator('.p-size').inputValue());
  await p.locator('.p-look').selectOption('box none');
  const project = await saved(page), before = sides(boxes(project)[1]), end = boxes(project)[1].time;
  const corners = await page.evaluate(async (t) => { (window as any).player.seek(t); await new Promise((r) => setTimeout(r, 300)); return [...document.querySelectorAll('polygon')].find((x) => x.getAttribute('stroke'))?.getAttribute('points'); }, end + 0.4);
  expect(corners).toContain(`${before[0]},${before[1]}`);
  await p.locator('.p-look').selectOption('circle none');
  expect(Math.abs(+(await p.locator('.p-size').inputValue()) - radius)).toBeLessThanOrEqual(1);
  expect(boxes(await saved(page))).toHaveLength(0);
});

test('an outline that is not a box is still not replaced without asking', async ({ page }) => {
  await start(page);
  await part(page, 1).locator('.p-point').click();
  await part(page, 1).locator('.p-look').selectOption('box none');
  await drag(page, [30, 40], [50, 50]);
  await part(page, 1).locator('.p-done').click();
  await saved(page);
  await page.evaluate(() => {
    const key = 'emuse_audioguide_autosave', p = JSON.parse(localStorage.getItem(key)!);
    p.annotations[0].keyframes.forEach((k: any) => { if (k.type === 'polygon') k.points[0].x -= 5; });
    window.addEventListener('pagehide', () => localStorage.setItem(key, JSON.stringify(p)));
  });
  await page.reload();
  let asked = 0;
  page.on('dialog', (d) => { asked++; return d.dismiss(); });
  await part(page, 1).locator('.p-point').click();
  expect(asked).toBe(1);
  await expect(page.locator('body')).not.toHaveClass(/pointing/);
});
