import { test, expect, devices, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { execFileSync } from 'child_process';
import { createServer, Server } from 'http';
import fs from 'fs';
import path from 'path';

test.use({ storageState: { cookies: [], origins: [] } });
const { defaultBrowserType, ...phone } = devices['Pixel 7'];

const project = (title: string, it: string, picture = 'carmignano.png') => {
  const audioTracks = [{ id: 'm', name: 'Main', src: 'silence:12', start: 0, volume: 1 }];
  return {
    version: 1, metadata: { title, artist: 'A painter', language: 'en', description: '' }, audioTracks, textCues: [],
    mediaCues: [{ id: 'p', type: 'image', label: 'Art', src: picture, start: 0, end: 12 }],
    annotations: [{ name: 'L', keyframes: [] }],
    languages: { en: { label: 'English', title, audioTracks }, it: { label: 'Italiano', title: it, audioTracks, from: 'en' } },
  };
};
async function addFromEditor(page: Page, data: any) {
  await page.goto('/editor.html');
  await page.locator('#project-tools summary').click();
  await page.setInputFiles('#import-file', { name: 'p.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
  await expect(page.locator('#simple-title')).toHaveValue(data.metadata.title);
  await page.click('#publish');
  await page.click('#publish-tour');
  await expect(page).toHaveURL(/tour\.html/);
  await expect(page.locator('#status')).toContainText(/is in the tour|left as it was/, { timeout: 15000 });
}
async function downloadSite(page: Page, dir: string) {
  const [zip] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
  expect(zip.suggestedFilename()).toBe('palace.zip');
  const file = path.join(dir, 'site.zip'), folder = path.join(dir, 'site', 'visit');
  await zip.saveAs(file);
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });
  execFileSync('unzip', ['-q', file, '-d', folder]); // fails if the zip is damaged
  return folder;
}
// A web space for the tour, which can be unplugged.
async function host(folder: string): Promise<{ url: string; server: Server; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    let name = decodeURIComponent(new URL(req.url!, 'http://x').pathname).replace('/visit/', '');
    if (!name || name.endsWith('/')) name += 'index.html';
    const file = path.join(folder, name);
    if (!fs.existsSync(file)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': name.endsWith('.js') ? 'text/javascript' : name.endsWith('.txt') ? 'text/plain' : 'text/html' });
    res.end(fs.readFileSync(file));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { url: `http://127.0.0.1:${(server.address() as any).port}/visit/`, server, close: () => new Promise((done) => { server.closeAllConnections(); server.close(() => done()); }) };
}

test('guides become one website with a welcome page, short addresses and QR labels', async ({ page, browser }, info) => {
  await addFromEditor(page, project('The Garden', 'Il giardino'));
  await addFromEditor(page, project('The Shepherds’ Café', 'I pastori'));
  await expect(page.locator('#stops li')).toHaveCount(2);
  await expect(page.locator('.slug')).toHaveCount(2);
  expect(await page.locator('.slug').evaluateAll((x) => x.map((i: any) => i.value))).toEqual(['the-garden', 'the-shepherds-cafe']);

  await page.click('#download');
  await expect(page.locator('#status')).toContainText('name first');
  await page.fill('#title', 'Palace');
  await page.fill('#about', 'Welcome <b>all</b>');
  await expect(page.locator('#print')).toBeDisabled();
  await page.fill('#address', 'nonsense');
  await expect(page.locator('#address-note')).toContainText('does not look like');
  await page.fill('#address', 'example.org/visit/index.html');
  await expect(page.locator('.label')).toHaveCount(2);
  await expect(page.locator('.label .u').first()).toHaveText('https://example.org/visit/the-garden/');
  await page.locator('#stops .down').first().click();
  await expect(page.locator('.label .u').first()).toHaveText('https://example.org/visit/the-shepherds-cafe/');
  await page.locator('.slug').first().fill('Shepherds');
  await page.locator('.slug').first().press('Tab');
  await expect(page.locator('.label .u').first()).toHaveText('https://example.org/visit/shepherds/');

  await page.reload(); // everything is kept
  await expect(page.locator('#title')).toHaveValue('Palace');
  await expect(page.locator('.label')).toHaveCount(2);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  // A corrected guide takes the place of the old one, at the same address.
  const asked: string[] = [];
  page.on('dialog', (d) => { asked.push(d.message()); d.accept(); });
  await addFromEditor(page, project('The Garden', 'Il giardino ducale'));
  expect(asked).toHaveLength(1); // another file with the same title: is it the same guide?
  expect(asked[0]).toContain('new version');
  await expect(page.locator('#stops li')).toHaveCount(2);

  const folder = await downloadSite(page, info.outputPath()), site = await host(folder);
  const context = await browser.newContext({ ...phone, locale: 'it-IT', storageState: { cookies: [], origins: [] } }), visitor = await context.newPage();
  await visitor.goto(site.url);
  await expect(visitor.locator('h1')).toHaveText('Palace');
  await expect(visitor.locator('#about')).toHaveText('Welcome <b>all</b>');
  await expect(visitor.locator('.name')).toHaveText(['I pastori', 'Il giardino ducale']);
  await expect(visitor.locator('#save')).toContainText('Scarica tutta la visita');
  expect((await new AxeBuilder({ page: visitor }).analyze()).violations).toEqual([]);
  await visitor.locator('ol a').first().tap();
  await expect(visitor.locator('#artwork-title')).toHaveText('I pastori');
  await visitor.selectOption('#lang-select', 'en');
  await visitor.locator('nav a').last().tap();
  await expect(visitor).toHaveURL(site.url + 'the-garden/index.html');
  await expect(visitor.locator('#artwork-title')).toHaveText('The Garden'); // the language goes along
  expect(await visitor.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await context.close();
  await site.close();
});

test('a visitor downloads the whole tour, uses it with no connection, and gets corrections', async ({ page, browser }, info) => {
  await addFromEditor(page, project('One', 'Uno'));
  await addFromEditor(page, project('Two', 'Due'));
  await page.fill('#title', 'Palace');
  const folder = await downloadSite(page, info.outputPath()), site = await host(folder), port = +new URL(site.url).port;
  const context = await browser.newContext({ locale: 'en-GB', storageState: { cookies: [], origins: [] } }), visitor = await context.newPage();
  await visitor.goto(site.url);
  await visitor.click('#save');
  await expect(visitor.locator('#saved')).toContainText('works without a connection');

  await site.close(); // nothing answers any more
  const other = await context.newPage(); // as from a QR code
  await other.goto(site.url + 'two/');
  await expect(other.locator('#artwork-title')).toHaveText('Two');
  await expect.poll(() => other.evaluate(() => (document.querySelector('#artwork-image-bg') as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await other.locator('nav a').first().click();
  await expect(other.locator('#artwork-title')).toHaveText('One');
  await visitor.reload();
  await expect(visitor.locator('#saved')).toContainText('works without a connection');

  // The author changes the site: online, visitors get the new one at once, and are offered to download it.
  const again = await host(folder);
  fs.writeFileSync(path.join(folder, 'version.txt'), 'newer');
  for (const f of ['index.html', 'one/index.html']) {
    const file = path.join(folder, f);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/"version":"[^"]+"/, '"version":"newer"').replaceAll('"One"', '"One, corrected"'));
  }
  await again.close();
  await new Promise<void>((done) => site.server.listen(port, '127.0.0.1', done));
  await visitor.goto(site.url + 'one/');
  await expect(visitor.locator('#artwork-title')).toHaveText('One, corrected');
  await visitor.goto(site.url);
  await expect(visitor.locator('#save')).toContainText('Download the new version');
  await visitor.click('#save');
  await expect(visitor.locator('#saved')).toContainText('works without a connection');
  expect(await visitor.evaluate(async () => (await caches.keys()).length)).toBe(1);
  await site.close();
  await context.close();
});

test('linked pictures are copied in, and those that cannot be are pointed out', async ({ page }) => {
  await page.route('https://pictures.test/**', (r) => r.request().url().includes('open')
    ? r.fulfill({ path: 'carmignano.png', headers: { 'access-control-allow-origin': '*', 'content-type': 'image/png' } }) : r.fulfill({ path: 'carmignano.png', headers: { 'access-control-allow-origin': 'https://only-here.test', 'content-type': 'image/png' } }));
  await addFromEditor(page, project('Open', 'Aperto', 'https://pictures.test/open.png'));
  await expect(page.locator('#stops .note')).toHaveCount(0);
  await addFromEditor(page, project('Closed', 'Chiuso', 'https://pictures.test/closed.png'));
  await expect(page.locator('#stops li').nth(1)).toContainText('Needs a connection');
  await page.setInputFiles('#files', { name: 'x.html', mimeType: 'text/html', buffer: Buffer.from('<p>no</p>') });
  await expect(page.locator('#status')).toContainText('“x.html” is not a guide');
});

test('a guide opened from the tour and published in another language takes its own place, in the original language', async ({ page }) => {
  page.on('dialog', (d) => { throw new Error('unexpected question: ' + d.message()); });
  await addFromEditor(page, project('The Garden', 'Il giardino'));
  await page.click('text=Make another guide');
  await expect(page.locator('#simple-title')).toHaveValue('');
  await expect(page).toHaveURL(/editor\.html$/);
  await page.goto('/tour.html');
  await page.click('#stops .edit');
  await expect(page.locator('#simple-title')).toHaveValue('The Garden');
  await page.click('#lang-chip-it');
  await page.fill('#simple-title', 'Il giardino nuovo');
  await page.click('#publish');
  await page.click('#publish-tour');
  await expect(page.locator('#status')).toContainText('is in the tour');
  await expect(page.locator('#stops .title')).toHaveText(['1. The Garden']);
  expect(await page.locator('.slug').inputValue()).toBe('the-garden');
  const [main, italian] = await page.evaluate(async () => {
    const { stored, pageParts } = await import('/tour.js' as any);
    const { project } = pageParts(await (await stored.get('guide:the-garden')).text());
    return [project.metadata, project.languages.it.title];
  });
  expect(main).toMatchObject({ title: 'The Garden', language: 'en' });
  expect(italian).toBe('Il giardino nuovo');
});
