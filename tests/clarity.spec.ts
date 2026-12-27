import { test, expect, Page } from '@playwright/test';
import fs from 'fs';

test.use({ storageState: { cookies: [], origins: [] } });
const call = (page: Page, fn: string, ...args: any[]) => page.evaluate(async ([name, a]) => { const m: any = await import('/player.js' as any); return m[name as string](...(a as any[])); }, [fn, args] as const);
const timed = (text: string, from = 0) => text.split(' ').map((word, i) => ({ word, start: from + i, end: from + i + 0.9 }));

test('subtitles never show the start of the next sentence', async ({ page }) => {
  await page.goto('/tour.html');
  const text = async (t: any) => (await call(page, 'captionLines', t)).map((l: any[]) => l.map((w) => w.word).join(' '));
  expect(await text({ words: timed('This is St. Mark. He wrote it. Look here.') })).toEqual(['This is St. Mark.', 'He wrote it.', 'Look here.']);
  expect(await text({ words: timed('one two three four'), clips: [{ count: 2 }, { count: 2 }] })).toEqual(['one two', 'three four']);
  const long = await text({ words: timed('The painter made this large picture for a chapel, where it stayed for almost two hundred years before it was sold.') });
  expect(long.join(' ')).toContain('chapel, where it stayed');
  expect(long.find((l: string) => l.endsWith('chapel,'))).toBeTruthy();
  for (const l of long) { expect(l.split(' ').length).toBeLessThan(11); expect(l.split(' ').length).toBeGreaterThan(1); }
  const lines = await call(page, 'captionLines', { words: timed('He wrote it. Look here.') });
  expect((await call(page, 'captionAt', lines, 2.95)).line).toHaveLength(3); // between the two
  expect((await call(page, 'captionAt', lines, 3)).word.word).toBe('Look');
  expect(await call(page, 'captionAt', lines, 9)).toBeNull();
});

test('the blur is gone before what is marked leaves the view', async ({ page }) => {
  await page.goto('/tour.html');
  const spot = { x: 80, y: 20, zoom: 3, radius: 8, type: 'circle', effect: 'blur' }, whole = { x: 50, y: 50, zoom: 1, type: 'none', effect: 'none' };
  const at = async (keys: any[], t: number) => call(page, 'effectOf', [await call(page, 'stateAt', keys, t)]);
  const keys = [{ ...spot, time: 0 }, { ...spot, time: 4 }, { ...whole, time: 6 }, { ...whole, time: 9 }];
  expect(await at(keys, 3)).toBe('blur(8px) brightness(0.8)');
  expect(await at(keys, 4.5)).toBe('blur(4px) brightness(0.9)');
  expect(await at(keys, 5)).toBe('none');
  expect(await at(keys, 6)).toBe('none'); // and at the very start of the next part
  expect(await at([{ ...spot, time: 0 }, { ...spot, x: 10, time: 2 }], 1)).toBe('blur(8px) brightness(0.8)'); // from one spot to another
});

test('highlights have an edge, dark under light colours', async ({ page }) => {
  await page.goto('/tour.html');
  const edges = await page.evaluate(async () => {
    const m: any = await import('/player.js' as any), svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.innerHTML = '<ellipse stroke="rgba(255,215,0,1)" stroke-width="2.5" vector-effect="non-scaling-stroke"/><ellipse stroke="rgba(20,20,60,0.5)" stroke-width="2" vector-effect="non-scaling-stroke"/><ellipse stroke="#000"/>';
    m.edgeLines(svg);
    return [svg.firstElementChild!.getAttribute('class'), ...[...svg.querySelectorAll('.edges > *')].map((e) => [e.getAttribute('stroke'), e.getAttribute('stroke-width')])];
  });
  expect(edges).toEqual(['edges', ['rgba(0,0,0,0.6)', '5.5'], ['rgba(255,255,255,0.3)', '5']]);
});

async function intake(page: Page, titles: string, names: string[]) {
  await page.goto('/tour.html');
  await page.waitForFunction(() => (window as any).ready);
  await page.click('#intake-open');
  await page.fill('#works', titles);
  await page.setInputFiles('#works-input', names.map((name) => ({ name, mimeType: 'image/png', buffer: Buffer.concat([fs.readFileSync('carmignano.png'), Buffer.from(name)]) })));
  await page.click('#works-make');
}
const pictured = (page: Page) => page.evaluate(async () => { const { shelfRun }: any = await import('/shelf.js' as any); return (await shelfRun('readonly', (s: any) => s.getAll())).map((g: any) => [g.title, !!JSON.parse(g.snap).mediaCues.length]).sort(); });

test('as many titles as pictures go together, in order', async ({ page }) => {
  await intake(page, 'Ann\nBea\nCleo', ['10.png', '2.png', '1.png']);
  await expect(page.locator('#status')).toContainText('3 drafts were made');
  await expect(page.locator('#status')).toContainText('“Ann”: 1.png, “Bea”: 2.png, “Cleo”: 10.png');
  expect(await pictured(page)).toEqual([['Ann', true], ['Bea', true], ['Cleo', true]]);
});

test('titles and pictures that do not even out are asked about', async ({ page }) => {
  let answer = false;
  page.on('dialog', (d) => { expect(d.message()).toContain('3 titles without a picture and 2 pictures without a title'); return answer ? d.accept() : d.dismiss(); });
  await intake(page, 'Ann\nBea\nCleo', ['1.png', '2.png']);
  await expect(page.locator('#status')).toContainText('Nothing was made');
  await expect(page.locator('#works')).toHaveValue('Ann\nBea\nCleo');
  answer = true;
  await page.click('#works-make');
  await expect(page.locator('#status')).toContainText('5 drafts were made');
});

async function wikimedia(page: Page, artist: string) {
  const ok = { 'access-control-allow-origin': '*' };
  await page.route(/wikipedia\.org|wikimedia\.org/, (r) => (new URL(r.request().url()).searchParams.get('prop') === 'imageinfo'
    ? r.fulfill({ headers: ok, json: { query: { pages: [{ imageinfo: [{ url: 'https://upload.wikimedia.org/x.png', descriptionurl: 'https://commons.wikimedia.org/x', extmetadata: { Artist: { value: artist }, LicenseShortName: { value: 'Public domain' }, ImageDescription: { value: 'A <b>garden</b>.' } } }] }] } } })
    : r.fulfill({ path: 'carmignano.png', headers: ok })));
  await page.goto('/editor.html');
}
async function link(page: Page) {
  await page.fill('#picture-link', 'https://commons.wikimedia.org/wiki/File:The_Garden_-_Google_Art_Project.jpg');
  await page.locator('#picture-link-form button').click();
}

test('a picture from Wikimedia fills in what is still empty, in the same step', async ({ page }) => {
  await wikimedia(page, '<a href="https://en.wikipedia.org/wiki/Ann">Ann Painter</a>');
  await page.fill('#simple-desc', 'Mine.');
  await page.locator('#simple-desc').blur();
  await link(page);
  await expect(page.locator('#simple-title')).toHaveValue('The Garden');
  await expect(page.locator('#simple-artist')).toHaveValue('Ann Painter');
  await expect(page.locator('#simple-desc')).toHaveValue('Mine.');
  await expect(page.locator('#toast')).toContainText('The title and the artist came from Wikimedia: check them.');
  await page.waitForTimeout(500);
  await page.click('#undo-action');
  await expect(page.locator('.picture-row')).toHaveCount(0);
  await expect(page.locator('#simple-title')).toHaveValue('');
});

test('whoever took a photo is not given as the artist, and the page says that linked pictures are copied in', async ({ page }) => {
  await wikimedia(page, '<a href="//commons.wikimedia.org/wiki/User:Bob">Bob</a>');
  await link(page);
  await expect(page.locator('#simple-desc')).toHaveValue('A garden.');
  await expect(page.locator('#simple-artist')).toHaveValue('');
  await page.click('#publish');
  await expect(page.locator('#publish-offline')).toContainText('copied into the file, so that it works without a connection');
});
