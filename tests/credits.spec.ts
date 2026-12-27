import { test, expect, Page } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] } });
const LINK = 'https://en.wikipedia.org/wiki/Hierophant#/media/File:Votive_relief.jpg';
const saved = async (page: Page) => { await page.waitForTimeout(450); return page.evaluate(() => JSON.parse(localStorage.getItem('emuse_audioguide_autosave')!)); };
const closed = { 'access-control-allow-origin': 'https://only-here.test' };
const open = { 'access-control-allow-origin': '*' };

// Wikipedia as it answers: its file links cannot be copied by other pages, the direct address can.
async function wikipedia(page: Page, about: Record<string, string> = { Artist: '<a href="//x">Ada <b>Photo</b></a>', LicenseShortName: 'CC BY-SA 4.0' }) {
  await page.route(/wikipedia\.org|wikimedia\.org/, (r) => {
    const url = r.request().url();
    if (url.includes('/w/api.php')) return r.fulfill({ headers: open, json: { query: { pages: [{ imageinfo: [{
      url: 'https://upload.wikimedia.org/full.png', thumburl: 'https://upload.wikimedia.org/thumb.png', descriptionurl: 'https://commons.wikimedia.org/wiki/File:Votive_relief.jpg',
      extmetadata: Object.fromEntries(Object.entries(about).map(([k, value]) => [k, { value }])) }] }] } } });
    return r.fulfill({ path: 'carmignano.png', headers: url.includes('upload.') ? open : closed });
  });
}
async function start(page: Page, link = LINK) {
  await page.goto('/editor.html');
  await page.fill('#picture-link', link);
  await page.click('#picture-link-form button');
  await page.fill('#simple-title', 'Relief');
  await page.fill('#simple-text', 'Look at the priest.\n\nNow step back.');
  await page.click('#simple-add');
  await expect(page.locator('.part')).toHaveCount(2);
}
async function download(page: Page) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#publish-html')]);
  const path = test.info().outputPath('guide.html');
  await file.saveAs(path);
  return path;
}

test('a picture from Wikipedia goes into the file, with its credit for the visitors', async ({ page, context }) => {
  await wikipedia(page);
  await start(page);
  await expect(page.locator('#pic-credit-0')).toHaveValue('Ada Photo, CC BY-SA 4.0, Wikimedia Commons');
  await page.click('#publish');
  await expect(page.locator('#publish-notes')).not.toContainText('credit');
  const path = await download(page);
  await expect(page.locator('#publish-html')).toHaveText('Download the guide');

  const visitor = await context.newPage(), asked: string[] = [];
  await visitor.route(/^https?:/, (r) => { if (r.request().resourceType() !== 'script') asked.push(r.request().url()); return r.abort(); });
  await visitor.goto('file://' + path);
  await expect.poll(() => visitor.evaluate(() => (document.querySelector('#artwork-image-bg') as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  expect(asked).toEqual([]);
  await visitor.click('#toggle-info');
  await expect(visitor.locator('#info-drawer .credit')).toHaveText('Votive relief: Ada Photo, CC BY-SA 4.0, Wikimedia Commons');
  await expect(visitor.locator('#info-drawer a')).toHaveAttribute('href', 'https://commons.wikimedia.org/wiki/File:Votive_relief.jpg');
});

test('a credit can be corrected or emptied, is not looked up again, and goes with its picture', async ({ page }) => {
  await wikipedia(page);
  await start(page);
  const credit = page.locator('#pic-credit-0');
  await expect(credit).toHaveValue(/Ada/);
  await credit.fill('Photo: the museum');
  await credit.press('Tab');
  expect((await saved(page)).mediaCues[0].credit).toBe('Photo: the museum');
  await page.click('#undo-action');
  await expect(credit).toHaveValue(/Ada/);
  await credit.fill('');
  await credit.press('Tab');
  await saved(page);
  await page.reload();
  await page.click('#publish');
  await expect(page.locator('#publish-notes')).toContainText('1 picture from another website without a credit');
  expect((await saved(page)).mediaCues[0].credit).toBe('');
});

test('finding the credit is not a step of its own to undo', async ({ page }) => {
  await wikipedia(page);
  await page.goto('/editor.html');
  await page.fill('#picture-link', LINK);
  await page.click('#picture-link-form button');
  await expect(page.locator('#pic-credit-0')).toHaveValue(/Ada/);
  await saved(page);
  await page.click('#undo-action');
  await expect(page.locator('#pic-credit-0')).toHaveCount(0);
});

test('for a work out of copyright the painter is not given as the photographer', async ({ page }) => {
  await wikipedia(page, { Artist: 'Tibout Regters', LicenseShortName: 'Public domain' });
  await start(page);
  await expect(page.locator('#pic-credit-0')).toHaveValue('Public domain, Wikimedia Commons');
});

test('a picture that cannot be copied is named, and the guide still downloads', async ({ page }) => {
  await page.route('https://closed.test/**', (r) => r.fulfill({ path: 'carmignano.png', headers: closed }));
  await start(page, 'https://closed.test/relief.png');
  await page.click('#publish');
  await expect(page.locator('#publish-notes')).toContainText('without a credit');
  const said: string[] = [];
  page.on('dialog', (d) => { said.push(d.message()); return d.accept(); });
  await download(page);
  await expect.poll(() => said.join()).toContain('https://closed.test/relief.png');
});

test('a circle stays on its detail while the view goes back to the whole picture', async ({ page, context }) => {
  await wikipedia(page);
  await start(page);
  await page.locator('.part').first().locator('.p-point').click();
  const box = (await page.locator('#artwork-stage').boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.8, box.y + box.height * 0.3);
  const project = await saved(page), end = project.timing.clips[0].end;
  expect(JSON.stringify(project.annotations)).not.toContain('mark');
  await page.click('#publish');
  const path = await download(page), visitor = await context.newPage();
  await visitor.goto('file://' + path);
  const look = async (p: Page, t: number) => p.evaluate(async (time) => {
    (window as any).player.seek(time);
    await new Promise((r) => setTimeout(r, 300));
    const e = [...document.querySelectorAll('ellipse')].find((x) => x.getAttribute('fill') === 'none');
    return { circle: e && ['cx', 'cy', 'rx'].map((k) => +(+e.getAttribute(k)!).toFixed(1)), zoom: +(/scale\(([\d.]+)/.exec((document.querySelector('#artwork-image-bg') as HTMLElement).style.transform)?.[1] ?? 1) };
  }, t);
  await page.click('#publish-close');
  for (const p of [page, visitor]) {
    const during = await look(p, end - 1), leaving = await look(p, end + 0.6);
    expect(during.circle).toBeTruthy();
    expect(leaving.circle).toEqual(during.circle);
    expect(leaving.zoom).toBeLessThan(during.zoom);
    expect((await look(p, end + 3)).circle).toBeFalsy();
  }
});

test('about the work can be written in the simple view', async ({ page }) => {
  await wikipedia(page);
  await start(page);
  await page.fill('#simple-desc', 'Marble, 2nd century AD.');
  expect((await saved(page)).metadata.description).toBe('Marble, 2nd century AD.');
  await page.reload();
  await expect(page.locator('#simple-desc')).toHaveValue('Marble, 2nd century AD.');
});

test('parts say when they show the whole picture, and the circle has a size control', async ({ page }) => {
  await wikipedia(page);
  await start(page);
  const [first, second] = [page.locator('.part').first(), page.locator('.part').nth(1)];
  await expect(second.locator('.p-shows')).toBeHidden();
  await first.locator('.p-point').click();
  const box = (await page.locator('#artwork-stage').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await first.locator('.p-size').fill('5');
  expect((await saved(page)).annotations[0].keyframes.some((k: any) => k.radius === 5 && k.type === 'circle')).toBe(true);
  await first.locator('.p-look').selectOption('none none');
  await expect(first.locator('.p-size')).toBeHidden();
  await first.locator('.p-done').click();
  await expect(second.locator('.p-shows')).toContainText('Shows the whole picture');
  await expect(first.locator('.p-shows')).toBeHidden();
  await saved(page);
  await second.locator('.p-del').click();
  await page.click('#toast button');
  await expect(second.locator('.p-shows')).toContainText('Shows the whole picture'); // also right after an undo
  await first.locator('.p-point').click();
  await first.locator('.p-clear').click();
  await expect(first.locator('.p-point')).toHaveText('Point at it');
});

for (const [name, translator] of [['cannot translate', 'unavailable'], ['never answers', 'available']]) {
  test(`the translation can be written by hand in a browser that ${name}`, async ({ page }) => {
    await page.addInitScript((state) => {
      (window as any).asked = 0;
      Object.defineProperty(window, 'Translator', { configurable: true, value: { availability: async () => { (window as any).asked++; return state; }, create: () => new Promise((yes) => { (window as any).answer = () => yes({ translate: async () => 'LATE', destroy() {} }); }) } });
    }, translator);
    await wikipedia(page);
    await start(page);
    await page.click('#lang-add');
    await page.check('[name="tr-lang"][value="it"]');
    if (translator === 'available') {
      await page.click('#tr-start');
      await expect(page.locator('#flow-check')).toContainText('Translating');
      await page.click('#flow-back-1');
      await page.click('#tr-manual');
    } else {
      await expect(page.locator('#tr-start')).toHaveText(/^Write the /);
      const before = await page.evaluate(() => (window as any).asked);
      await page.click('#tr-start');
      expect(await page.evaluate(() => (window as any).asked)).toBe(before);
    }
    await expect(page.locator('.tr-text')).toHaveCount(3, { timeout: 1000 });
    await expect(page.locator('#flow-to-voice')).toBeEnabled();
    await page.locator('.tr-text').first().fill('Rilievo');
    await page.evaluate(() => (window as any).answer?.());
    await page.waitForTimeout(300);
    await expect(page.locator('.tr-text')).toHaveCount(3);
    await expect(page.locator('.tr-text').first()).toHaveValue('Rilievo');
  });
}

test('a guide without an artist does not name the painter of the demo', async ({ page, context }) => {
  await wikipedia(page);
  await start(page);
  await page.click('#publish');
  const path = await download(page), visitor = await context.newPage();
  await visitor.goto('file://' + path);
  await expect(visitor.locator('#artwork-title')).toHaveText('Relief');
  await expect(visitor.locator('#artwork-artist')).toBeEmpty();
  await expect(visitor.locator('body')).not.toContainText('Carmignani');
});
