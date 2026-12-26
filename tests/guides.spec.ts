import { test, expect, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import fs from 'fs';

test.use({ storageState: { cookies: [], origins: [] } });
const titles = (page: Page) => page.locator('#guide-list .what > b');
async function make(page: Page, title: string) {
  await page.setInputFiles('#picture-file', 'carmignano.png');
  await expect(page.locator('#artwork-image-bg')).toBeVisible();
  await page.fill('#simple-title', title);
  await page.fill('#simple-text', `This is ${title}.`);
  await page.click('#simple-add');
  await expect(page.locator('.part')).toHaveCount(1);
}
const width = (page: Page) => page.evaluate(() => (document.querySelector('#artwork-image-bg') as HTMLImageElement).naturalWidth);

test('several guides are kept, with their pictures, and opened again', async ({ page }) => {
  page.on('dialog', (d) => { throw new Error('unexpected question: ' + d.message()); });
  await page.goto('/editor.html');
  await make(page, 'First');
  await page.click('#my-guides'); // at once: the last change is not lost
  await expect(titles(page)).toHaveText(['First']);
  await page.click('#new-project');
  await expect(page.locator('#simple-title')).toHaveValue('');
  await expect(page.locator('.part')).toHaveCount(0);
  await make(page, 'Second');
  await page.click('#my-guides');
  await expect(titles(page)).toHaveText(['Second', 'First']);
  await expect(page.locator('#guide-list li').first()).toContainText('Open now');
  await expect.poll(() => page.locator('#guide-list img').evaluateAll((x: any[]) => x.map((i) => i.naturalWidth > 0))).toEqual([true, true]);
  expect((await new AxeBuilder({ page }).include('#guides-panel').analyze()).violations).toEqual([]);

  // Two days later the clean-up of unused files must leave the pictures of both guides.
  await page.evaluate(() => new Promise<void>((done) => {
    const open = indexedDB.open('emuse_audioguide_files');
    open.onsuccess = () => {
      const tx = open.result.transaction('files', 'readwrite'), files = tx.objectStore('files');
      files.put({ blob: new Blob(['x']), savedAt: 0 }, 'unused');
      files.openCursor().onsuccess = (e: any) => { const c = e.target.result; if (c) { c.update({ ...c.value, savedAt: Date.now() - 48 * 3600e3 }); c.continue(); } };
      tx.oncomplete = () => { open.result.close(); done(); };
    };
  }));
  await page.reload();
  await expect(page.locator('#simple-title')).toHaveValue('Second');
  await expect.poll(() => page.evaluate(() => new Promise((done) => {
    const open = indexedDB.open('emuse_audioguide_files');
    open.onsuccess = () => { open.result.transaction('files').objectStore('files').getAllKeys().onsuccess = (e: any) => { const k = e.target.result; open.result.close(); done([k.length, k.includes('unused')]); }; };
  }))).toEqual([2, false]);

  await page.click('#my-guides');
  await page.click('.g-open');
  await expect(page.locator('#simple-title')).toHaveValue('First');
  await expect.poll(() => width(page)).toBeGreaterThan(0);
  await page.click('#undo-action'); // does not go back into the other guide
  await expect(page.locator('#simple-title')).toHaveValue('First');

  page.removeAllListeners('dialog');
  page.on('dialog', (d) => d.accept());
  await page.click('#my-guides');
  await page.locator('#guide-list li', { hasText: 'First' }).locator('.g-delete').click();
  await expect(titles(page)).toHaveText(['Second']);
  await page.click('#guides-close');
  await expect(page.locator('#simple-title')).toHaveValue('');
});

test('a downloaded guide opens in the editor again, and is known if it is still here', async ({ page, browser }, info) => {
  await page.goto('/editor.html');
  await make(page, 'Garden');
  await page.click('#publish');
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#publish-html')]);
  const path = info.outputPath('garden.html');
  await file.saveAs(path);
  await page.click('#publish-close');
  await page.fill('#simple-title', 'Garden, corrected');
  const asked: string[] = [];
  page.on('dialog', (d) => { asked.push(d.message()); d.dismiss(); });
  await page.click('#my-guides');
  await page.setInputFiles('#import-file', path);
  await expect.poll(() => asked.length).toBe(1);
  expect(asked[0]).toContain('already in My guides');
  await page.waitForTimeout(300);
  await expect(page.locator('#simple-title')).toHaveValue('Garden, corrected');

  const other = await (await browser.newContext({ storageState: undefined })).newPage(); // another computer
  await other.goto('/editor.html');
  await other.setInputFiles('#import-file', path);
  await expect(other.locator('#simple-title')).toHaveValue('Garden');
  await expect(other.locator('.part textarea')).toHaveValue('This is Garden.');
  await expect.poll(() => width(other)).toBeGreaterThan(0);
  await other.reload();
  await expect.poll(() => width(other)).toBeGreaterThan(0);
  await other.context().close();

  const wrong = info.outputPath('page.html');
  fs.writeFileSync(wrong, '<p>Hello</p>');
  await page.setInputFiles('#import-file', wrong);
  await expect.poll(() => asked.at(-1)).toContain('not a guide');
});

test('a guide from before there was a list is kept, and looking at a demo adds nothing', async ({ page }) => {
  await page.goto('/editor.html');
  await make(page, 'Old one');
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const old = JSON.parse(localStorage.getItem('emuse_audioguide_autosave')!);
    delete old.id;
    window.addEventListener('pagehide', () => { localStorage.setItem('emuse_audioguide_autosave', JSON.stringify(old)); });
  });
  await page.goto('/player.html');
  await page.evaluate(() => new Promise((done) => { const r = indexedDB.deleteDatabase('emuse_audioguide_guides'); r.onsuccess = r.onerror = done; }));
  await page.goto('/editor.html');
  await expect(page.locator('#simple-title')).toHaveValue('Old one');
  await page.locator('#project-tools summary').click();
  await page.click('#load-shepherds');
  await expect(page.locator('#simple-title')).toHaveValue(/Shepherds/);
  await page.waitForTimeout(1200);
  await page.click('#my-guides');
  await expect(titles(page)).toHaveText(['Old one']);
  await page.click('#guides-close');
  await page.fill('#simple-title', 'My Shepherds');
  await page.click('#my-guides');
  await expect(titles(page)).toHaveText(['My Shepherds', 'Old one']);
});

test('the front page says what this is, and older links to guides still open', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('h1')).toContainText('Make an audioguide');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  for (const size of [{ width: 375, height: 700 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(size);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  }
  await page.click('text=Another example');
  await expect(page.locator('#artwork-title')).toHaveText('Adoration of the Shepherds');
  const link = '#project=' + Buffer.from(JSON.stringify({ version: 1, metadata: { title: 'Shared before' }, audioTracks: [{ id: 'm', src: 'silence:5' }], mediaCues: [], annotations: [] })).toString('base64url');
  await page.goto('/index.html' + link);
  await expect(page.locator('#artwork-title')).toHaveText('Shared before');
  await page.goto('/');
  await page.click('text=Make a guide');
  await expect(page).toHaveURL(/editor\.html$/);
});
