import { test, expect, Page } from '@playwright/test';
import { readFileSync } from 'fs';
import { pathToFileURL } from 'url';

const AUTOSAVE_KEY = 'emuse_audioguide_autosave';

const saved = (page: Page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), AUTOSAVE_KEY);

async function openEditor(page: Page) {
  await page.goto('/editor.html');
  await expect.poll(() => saved(page)).not.toBeNull();
}

async function importProject(page: Page, project: unknown) {
  await page.setInputFiles('#import-file', {
    name: 'project.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)),
  });
}

async function uploadArtwork(page: Page) {
  await page.click('.tab-btn[data-tab="media"]');
  if (await page.locator('.cue-file').count() === 0) await page.click('#add-media-img');
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.cue-file').first().click();
  await (await chooser).setFiles('carmignano.png');
  await expect(page.locator('.c-src').first()).toHaveValue(/^blob:/);
}

async function download(page: Page, button: string) {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click(button)]);
  const file = test.info().outputPath(dl.suggestedFilename()); // keep the extension, file:// pages need it
  await dl.saveAs(file);
  return file;
}

const artworkWidth = (page: Page) =>
  page.locator('#artwork-image-bg').evaluate((el: HTMLImageElement) => (el.complete ? el.naturalWidth : 0));

const project = {
  version: 1,
  metadata: { title: 'Uno', artist: 'A', language: 'it', description: '' },
  audioTracks: [{ id: 'a', name: 'Voce', src: 'demo.mp3', start: 0, trimStart: 0, duration: 0, volume: 1 }],
  mediaCues: [{ id: 'm', type: 'image', label: 'Art', src: 'carmignano.png', start: 0, end: 60 }],
  textCues: [{ id: 't', text: 'ciao', start: 0, end: 5, position: 'top', color: '#ffffff' }],
  languages: {
    it: { label: 'Italiano', title: 'Uno', artist: 'A', textCues: [{ id: 't', text: 'ciao', start: 0, end: 5 }] },
    en: { label: 'English', title: 'One', artist: 'A', textCues: [{ id: 't', text: 'hello', start: 0, end: 5 }] },
  },
  annotations: [],
};

test('title, text cue and canvas edits survive a reload', async ({ page }) => {
  await openEditor(page);
  await page.click('.tab-btn[data-tab="text"]');
  await page.click('#add-text-cue');
  await page.fill('.tc-text', 'Nuovo testo');
  await page.click('.tab-btn[data-tab="info"]');
  await page.fill('#meta-title', 'Titolo nuovo');
  const box = (await page.locator('#viewport-container').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);

  await page.reload(); // immediately: the pending save must be flushed
  await expect(page.locator('#meta-title')).toHaveValue('Titolo nuovo');
  await expect(page.locator('.tc-text')).toHaveValue('Nuovo testo');
  await expect(page.locator('.keyframe-item')).toHaveCount(1);
});

test('undo and redo cover text edits', async ({ page }) => {
  await openEditor(page);
  await page.click('.tab-btn[data-tab="info"]');
  await page.fill('#meta-title', 'Primo');
  await expect.poll(async () => (await saved(page)).metadata.title).toBe('Primo');
  await page.fill('#meta-title', 'Secondo');
  await page.click('#undo-action');
  await expect(page.locator('#meta-title')).toHaveValue('Primo');
  await page.waitForTimeout(500); // the autosave after the click must not discard redo
  await page.click('#redo-action');
  await expect(page.locator('#meta-title')).toHaveValue('Secondo');
});

test('uploaded files are still there in a new tab', async ({ page, context }) => {
  await openEditor(page);
  await uploadArtwork(page);
  await expect.poll(async () => (await saved(page)).mediaCues[0]?.src).toMatch(/^stored-file:/);
  await page.close();

  const next = await context.newPage();
  await next.goto('/editor.html');
  await expect(next.locator('.c-src').first()).toHaveValue(/^blob:/);
  await expect.poll(() => artworkWidth(next)).toBeGreaterThan(0);
  await expect(next.locator('#save-status')).toBeHidden();
});

test('a failed autosave is reported', async ({ page }) => {
  await openEditor(page);
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new Error('full'); }; });
  await page.click('#add-keyframe');
  await expect(page.locator('#save-status')).toContainText('Autosave failed');
});

test('edits to a language are kept when switching and reloading', async ({ page }) => {
  await openEditor(page);
  await importProject(page, project);
  await page.click('.tab-btn[data-tab="info"]');
  await expect(page.locator('#meta-title')).toHaveValue('Uno');
  await page.fill('#meta-title', 'Uno bis');
  await page.click('.tab-btn[data-tab="text"]');
  await page.fill('.tc-text', 'ciao bis');
  await page.click('.tab-btn[data-tab="info"]');
  await page.click('#lang-chip-en');
  await expect(page.locator('#meta-title')).toHaveValue('One');
  await page.fill('#meta-title', 'One bis');

  await page.reload();
  await expect(page.locator('#lang-chip-en')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#meta-title')).toHaveValue('One bis');
  await page.click('.tab-btn[data-tab="info"]');
  await page.click('#lang-chip-it');
  await expect(page.locator('#meta-title')).toHaveValue('Uno bis');
  await expect(page.locator('.tc-text')).toHaveValue('ciao bis');
});

test('an exported project with an upload can be imported again', async ({ page }) => {
  await openEditor(page);
  await importProject(page, project);
  await expect(page.locator('#meta-title')).toHaveValue('Uno');
  await uploadArtwork(page);
  const file = await download(page, '#export-project');
  const exported = JSON.parse(readFileSync(file, 'utf8'));
  expect(exported.mediaCues[0].src).toMatch(/^data:image\/png;base64,/);
  expect(exported.languages.en.title).toBe('One');

  page.once('dialog', (d) => { expect(d.message()).toContain('already in My guides'); d.accept(); });
  await importProject(page, { ...exported, metadata: { ...exported.metadata, title: 'Reimportato' } });
  await expect(page.locator('#meta-title')).toHaveValue('Reimportato');
  await expect.poll(async () => (await saved(page)).mediaCues[0].src).toMatch(/^stored-file:/);
  await expect.poll(() => artworkWidth(page)).toBeGreaterThan(0);
});

test('a published page works on its own', async ({ page, context, baseURL }) => {
  await openEditor(page);
  await importProject(page, project);
  await expect(page.locator('#meta-title')).toHaveValue('Uno');
  await uploadArtwork(page);
  await page.click('#publish');
  const file = await download(page, '#publish-html');
  // Publishing must not replace the editor's own sources.
  await expect(page.locator('.c-src').first()).toHaveValue(/^blob:/);

  const published = await context.newPage();
  const requests: string[] = [];
  published.on('request', (r) => requests.push(r.url()));
  await published.goto(pathToFileURL(file).href);
  await expect(published.locator('.em-play')).toBeVisible();
  await expect(published.locator('#artwork-title')).toHaveText('Uno');
  await expect.poll(() => artworkWidth(published)).toBeGreaterThan(0);
  await expect(published.locator('.word').first()).toBeAttached();
  await published.click('.em-play');
  await expect.poll(() => published.evaluate(() => (window as any).player.currentTime)).toBeGreaterThan(0.2);
  expect(requests.filter((u) => u.startsWith(baseURL!))).toEqual([]);
});

test('imported text is shown as text, not run as HTML', async ({ page }) => {
  await openEditor(page);
  const evil = '"><img src=x onerror="window.pwned=1">';
  await importProject(page, {
    ...project, languages: null,
    mediaCues: [{ ...project.mediaCues[0], type: 'image', label: evil }],
    audioTracks: [{ ...project.audioTracks[0], name: evil }],
    textCues: [{ ...project.textCues[0], text: '</textarea>' + evil }],
    annotations: [{ name: evil, keyframes: [{ time: evil, type: evil, x: evil, y: evil, zoom: evil }] }],
  });
  await expect(page.locator('.c-label')).toHaveValue(evil);
  await expect(page.locator('.t-name')).toHaveValue(evil);
  await expect(page.locator('.tc-text')).toHaveValue('</textarea>' + evil);
  await expect(page.locator('#control-pane img:not(.logo)')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).pwned)).toBeUndefined();
});
