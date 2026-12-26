import { test, expect, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import fs from 'fs';

test.use({ storageState: { cookies: [], origins: [] } });
const { execFileSync } = require('child_process');
const read = (page: Page, fn: string, ...args: any[]) => page.evaluate(async ([name, a]) => { const m: any = await import('/series.js' as any); return m[name as string](...(a as any[])); }, [fn, args] as const);
const stops = (page: Page) => page.locator('#stops li[data-i]');
const ok = { 'access-control-allow-origin': '*' };
async function wikipedia(page: Page) {
  await page.route(/wikipedia\.org|wikimedia\.org/, (r) => {
    const url = new URL(r.request().url()), q = url.searchParams;
    if (q.get('list') === 'categorymembers') return r.fulfill({ headers: ok, json: { query: { categorymembers: [{ title: 'File:Marble torch.jpg' }, { title: 'File:Notes.pdf' }, { title: 'File:DSCF2286Piglet, small.jpg' }] } } });
    if (q.get('prop') === 'imageinfo') return r.fulfill({ headers: ok, json: { query: { pages: [{ imageinfo: [{ url: 'https://upload.wikimedia.org/x.png', thumburl: 'https://upload.wikimedia.org/x.png', descriptionurl: 'https://commons.wikimedia.org/wiki/x',
      extmetadata: { Artist: { value: 'Ada' }, LicenseShortName: { value: 'CC BY 4.0' }, ImageDescription: { value: `<b>About</b> ${q.get('titles')} in ${q.get('iiextmetadatalanguage')}` } } }] }] } } });
    return r.fulfill({ path: 'carmignano.png', headers: ok });
  });
}
async function drafts(page: Page, list: string, files: any[] = []) {
  await page.goto('/tour.html');
  await page.waitForFunction(() => (window as any).ready);
  await page.click('#intake-open');
  await page.fill('#works', list);
  if (files.length) await page.setInputFiles('#works-input', files);
  await page.selectOption('#works-lang', 'en');
  await page.click('#works-make');
  await expect(page.locator('#status')).toContainText(/made/);
}
const where = (page: Page) => page.locator('#series-where');
async function write(page: Page, text: string) {
  await page.fill('#simple-text', text);
  await page.click('#simple-add');
  await expect(page.locator('.part').first()).toBeVisible();
  await page.waitForTimeout(400);
}

test('lists of works are read, from links to spreadsheets', async ({ page }) => {
  await page.goto('/tour.html');
  const plain = { artist: '', credit: '', about: '' };
  expect((await read(page, 'parseWorks', 'https://a.test/x.jpg\n\nBust, of a man\nThe Vase - https://a.test/v.jpg')).works).toEqual([
    { ...plain, title: '', picture: 'https://a.test/x.jpg' }, { ...plain, title: 'Bust, of a man', picture: '' }, { ...plain, title: 'The Vase', picture: 'https://a.test/v.jpg' }]);
  const table = await read(page, 'parseWorks', 'Room;Titolo;Artist;Inventory;Picture;Year\r\n3;"A ""big"" vase; blue";Ann;77;vase.jpg;1650\r\n;;;;;');
  expect(table).toEqual({ ignored: ['Inventory'], works: [{ title: 'A "big" vase; blue', artist: 'Ann', picture: 'vase.jpg', credit: '', about: '1650. 3' }] });
  expect((await read(page, 'parseWorks', 'Vase\tAnn\t1650')).works[0]).toMatchObject({ title: 'Vase', artist: 'Ann', about: '1650' });
  for (const [name, title] of [['a/b/Votive_relief%20x.jpg', 'Votive relief x'], ['IMG_2041.jpg', 'IMG 2041'], ['IMG_2041_Vase.jpg', 'Vase'], ['https://en.wikipedia.org/wiki/Art#/media/File:The_Vase.jpg', 'The Vase'], ['100%.jpg', '100%']]) expect(await read(page, 'titleFrom', name)).toBe(title);
});

test('a category becomes drafts, which are written one after the other and leave nothing unfinished in the website', async ({ page }) => {
  test.setTimeout(60000);
  page.on('dialog', (d) => { throw new Error('unexpected question: ' + d.message()); });
  await wikipedia(page);
  await drafts(page, 'https://commons.wikimedia.org/wiki/Category:Things\nA third work');
  await expect(page.locator('#stops .title')).toHaveText(['1. Marble torch', '2. Piglet, small', '3. A third work']);
  await expect(stops(page).first()).toContainText('Not in the tour yet');
  await expect(stops(page).nth(2).locator('.steps')).toHaveText(/No picture\s*No text/);
  await expect(page.locator('#download')).toBeDisabled();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await stops(page).first().locator('.edit').click();
  await expect(where(page)).toContainText('Work 1 of 3');
  await expect(page.locator('#simple-title')).toHaveValue('Marble torch');
  await expect(page.locator('#simple-desc')).toHaveValue('About File:Marble_torch.jpg in en');
  await expect(page.locator('#pic-credit-0')).toHaveValue('Ada, CC BY 4.0, Wikimedia Commons');
  await expect(page.locator('#series-prev')).toBeDisabled();
  expect((await new AxeBuilder({ page }).include('#series-bar').analyze()).violations).toEqual([]);
  await page.selectOption('#simple-voice', 'none');
  await write(page, 'This is a torch.\n\nLook at the flame.');
  await page.locator('.part').first().locator('.p-point').click();
  await page.locator('.part').first().locator('.p-look').selectOption('circle blur');
  const b = (await page.locator('#artwork-stage').boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await page.keyboard.press('Escape');
  await page.click('#publish');
  await page.click('#publish-next');

  await expect(where(page)).toContainText('Work 2 of 3', { timeout: 15000 });
  await expect(page).toHaveURL(/editor\.html$/);
  await expect(page.locator('#simple-title')).toHaveValue('Piglet, small');
  await expect(page.locator('#simple-voice')).toHaveValue('none'); // as in the work before
  await write(page, 'This is a piglet.');
  await page.locator('.part').first().locator('.p-point').click();
  await expect(page.locator('.part').first().locator('.p-look')).toHaveValue('circle blur');
  await page.keyboard.press('Escape');
  await page.click('#series-next');
  await expect(where(page)).toContainText('Work 3 of 3');
  await expect(page.locator('#series-next')).toBeDisabled();
  await expect(page.locator('.part')).toHaveCount(0);
  await page.click('#series-prev');
  await expect(page.locator('.p-text')).toHaveValue('This is a piglet.');

  await page.click('#series-all');
  await expect(page.locator('#overall')).toContainText('1 of 3 works are in the tour.');
  await expect(stops(page).first().locator('.where')).toHaveText('In the tour');
  await expect(stops(page).first()).toContainText('✓ Points at details');
  await expect(stops(page).nth(1)).toContainText('1 part without a voice');
  await page.fill('#address', 'example.org/visit');
  await expect(page.locator('.label')).toHaveCount(1);
  await expect(page.locator('#address-note')).toContainText('2 works are not in the tour yet');
  await page.fill('#title', 'Things');
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
  const zip = test.info().outputPath('t.zip');
  await file.saveAs(zip);
  expect(execFileSync('unzip', ['-Z1', zip]).toString().trim().split('\n').sort()).toEqual(['index.html', 'marble-torch/index.html', 'sw.js', 'version.txt']);
});

test('a guide in two languages counts as unchanged whichever of them is open', async ({ page }) => {
  await page.goto('/tour.html');
  const cue = { src: 'a.png', start: 0 }, languages = { en: { title: 'Vase' }, it: { title: 'Vaso' } };
  const of = (over: any) => read(page, 'stampOf', { metadata: { title: 'Vase' }, mediaCues: [cue], languages, annotations: [{ keyframes: [{ x: 1, time: 2 }] }], ...over });
  const stamp = await of({});
  expect(await of({ metadata: { title: 'Vaso' }, mediaCues: [{ start: 4, src: 'a.png', credit: '' }], annotations: [{ keyframes: [{ time: 3, x: 1, points: [] }] }] })).toBe(stamp);
  expect(await of({ languages: { ...languages, it: { title: 'Il vaso' } } })).not.toBe(stamp);
  expect(await of({ annotations: [{ keyframes: [{ x: 2, time: 2 }] }] })).not.toBe(stamp);
});

test('a work says when it changed after it was added, and not because it was only opened', async ({ page }) => {
  await wikipedia(page);
  await drafts(page, 'https://en.wikipedia.org/wiki/Art#/media/File:Vase.jpg');
  await stops(page).first().locator('.edit').click();
  await expect(where(page)).toContainText('Work 1 of 1');
  await write(page, 'This is a vase.');
  await page.click('#publish');
  await expect(page.locator('#publish-next')).toBeHidden();
  await page.click('#publish-tour');
  await expect(page.locator('#status')).toContainText('is in the tour', { timeout: 15000 });
  await expect(stops(page)).toHaveCount(1);
  await expect(page.locator('.slug')).toHaveValue('vase');
  await stops(page).first().locator('.edit').click();
  await expect(where(page)).toContainText('Work 1 of 1');
  await page.waitForTimeout(500);
  await page.click('#series-all');
  await expect(stops(page).first().locator('.where')).toHaveText('In the tour');
  await stops(page).first().locator('.edit').click();
  await expect(where(page)).toContainText('Work 1 of 1');
  await write(page, 'It is blue.');
  await page.click('#series-all');
  await expect(stops(page).first().locator('.where')).toContainText('Changed since you added it');
});

test('a CSV file finds its pictures, says what it could not use, and is not added twice', async ({ page }) => {
  await wikipedia(page);
  const csv = { name: 'works.csv', mimeType: 'text/csv', buffer: Buffer.from('\uFEFFTitle,Artist,Image,Inventory\nThe Garden,Ann,garden.png,1\nThe Lost One,Bob,lost.png,2\n') };
  const picture = (name: string) => ({ name, mimeType: 'image/png', buffer: Buffer.concat([fs.readFileSync('carmignano.png')]) });
  await drafts(page, '', [csv, picture('Garden.png'), picture('Old_wall.png')]);
  await expect(page.locator('#status')).toContainText('3 drafts were made');
  await expect(page.locator('#status')).toContainText('“lost.png” is missing');
  await expect(page.locator('#status')).toContainText('not used: Inventory');
  await expect(page.locator('#stops .title')).toHaveText(['1. The Garden', '2. The Lost One', '3. Old wall']);
  await stops(page).first().locator('.edit').click();
  await expect(page.locator('#simple-artist')).toHaveValue('Ann');
  await expect.poll(() => page.evaluate(() => (document.querySelector('#artwork-image-bg') as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);

  await drafts(page, 'The New One', [picture('Old_wall.png')]);
  await expect(page.locator('#status')).toContainText('One draft was made');
  await expect(stops(page)).toHaveCount(4);
  const asked: string[] = [];
  page.on('dialog', (d) => { asked.push(d.message()); return d.accept(); });
  await stops(page).nth(3).locator('.remove').click();
  await expect(stops(page)).toHaveCount(3);
  expect(asked[0]).toContain('Delete the draft “The New One”');
  await page.goto('/editor.html');
  await page.click('#my-guides');
  await expect(page.locator('#guide-list')).toContainText('Old wall');
  await expect(page.locator('#guide-list')).not.toContainText('The New One');
});

test('a guide that is not in the tour shows nothing about a series', async ({ page }) => {
  await drafts(page, 'One\nTwo');
  await page.click('text=Make another guide');
  await expect(page.locator('#path')).toBeVisible();
  await page.waitForTimeout(300);
  await expect(page.locator('#series-bar')).toBeHidden();
  await page.click('#my-guides');
  await page.locator('#guide-list li', { hasText: 'Two' }).locator('.g-open').click();
  await expect(where(page)).toContainText('Work 2 of 2');
});
