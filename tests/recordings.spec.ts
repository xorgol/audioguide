import { test, expect, Page } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] } });
const saved = async (page: Page) => { await page.waitForTimeout(450); return page.evaluate(() => JSON.parse(localStorage.getItem('emuse_audioguide_autosave')!)); };
const parts = (page: Page) => page.locator('.part');
const rows = (page: Page) => page.locator('.rec-row');
const chosen = (page: Page) => page.locator('.rec-row select').evaluateAll((all) => all.map((s) => (s as HTMLSelectElement).selectedOptions[0].textContent));
// A studio file: 48 kHz, 24 bits, stereo, with silence before and after the sound.
function studio(name: string, seconds: number, before = 0.8, after = 1) {
  const rate = 48000, n = Math.round(rate * (before + seconds + after)), b = Buffer.alloc(44 + n * 6);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 6, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 6, 28); b.writeUInt16LE(6, 32); b.writeUInt16LE(24, 34); b.write('data', 36); b.writeUInt32LE(n * 6, 40);
  for (let i = Math.round(rate * before); i < rate * (before + seconds); i++) { const v = Math.round(2e6 * Math.sin(i * 0.05)); b.writeIntLE(v, 44 + i * 6, 3); b.writeIntLE(v, 47 + i * 6, 3); }
  return { name, mimeType: 'audio/wav', buffer: b };
}
async function write(page: Page, text: string) {
  await page.goto('/editor.html');
  await page.setInputFiles('#picture-file', 'carmignano.png');
  await expect(page.locator('#artwork-image-bg')).toBeVisible();
  await page.fill('#simple-title', 'The Garden');
  await page.fill('#simple-text', text);
  await page.click('#simple-add');
}
const THREE = 'This is the palace garden.\n\nLook at the big vase in the middle.\n\nNow you can go on to the next room.';

test('from the script to the finished guide, although the parts were moved meanwhile', async ({ page, context }) => {
  await write(page, THREE);
  await parts(page).nth(1).locator('.p-point').click();
  const box = (await page.locator('#artwork-stage').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await parts(page).nth(1).locator('.p-point').click();

  await page.click('#simple-view .rec-open');
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#rec-script')]);
  expect(file.suggestedFilename()).toBe('the-garden-recording-script.html');
  const path = test.info().outputPath('script.html');
  await file.saveAs(path);
  const script = await context.newPage();
  await script.goto('file://' + path);
  await expect(script.locator('tr')).toHaveCount(3);
  await expect(script.locator('tr').nth(1)).toContainText('02');
  await expect(script.locator('tr').nth(1)).toContainText('Look at the big vase in the middle.');

  // While the studio records: the last part goes up, a new one is written, and a text is changed.
  await page.click('#rec-close');
  await parts(page).nth(2).locator('.p-up').click();
  await page.fill('#simple-text', 'A part that came later.');
  await page.click('#simple-add');
  await parts(page).nth(0).locator('textarea').fill('This is the garden of the palace.');
  await parts(page).nth(0).locator('textarea').blur();
  await page.reload();
  await expect(parts(page)).toHaveCount(4);

  await page.click('#simple-view .rec-open');
  await page.setInputFiles('#rec-files', [studio('Garden 2024 - 03.wav', 3), studio('Garden 2024 - 01.wav', 2.5), studio('Garden 2024 - 02 take 1.wav', 5), studio('Garden 2024 - 02 take 2.wav', 4)]);
  await expect(rows(page)).toHaveCount(4);
  expect(await chosen(page)).toEqual(['Garden 2024 - 01.wav', 'Garden 2024 - 03.wav', 'Garden 2024 - 02 take 2.wav', 'No recording: stays as it is']);
  await expect(page.locator('#rec-status')).toContainText('Not used: Garden 2024 - 02 take 1.wav');
  await expect(rows(page).nth(0)).toContainText('You changed this text');
  await expect(rows(page).nth(1)).toContainText('(03 in the script)');
  await page.click('#rec-apply');
  await expect(page.locator('#rec-status')).toContainText('3 recordings added');
  await page.click('#rec-close');

  const p = await saved(page), clips = p.timing.clips, voice = clips.map((c: any) => p.audioTracks.find((t: any) => t.clip === c.id));
  [2.5, 3, 4].forEach((s, i) => { // without the silence around it, and the part is as long as its voice
    expect(voice[i].duration).toBeGreaterThan(s);
    expect(voice[i].duration).toBeLessThan(s + 0.5);
    expect(clips[i].end - clips[i].start).toBeCloseTo(voice[i].duration, 1);
    expect(voice[i].start).toBe(clips[i].start);
  });
  expect(voice[3].type).toBe('tts');
  clips.slice(1).forEach((c: any, i: number) => expect(c.start).toBeGreaterThan(clips[i].end));
  const focus = p.annotations[0].keyframes.filter((k: any) => k.zoom === 2).map((k: any) => k.time);
  expect(focus[0]).toBeGreaterThan(clips[2].start);
  expect(focus.at(-1)).toBeCloseTo(clips[2].end, 1);
  // Studio files are made smaller: 4 seconds were 1.6 MB.
  const size = await page.evaluate(async () => { const db: any = await new Promise((ok) => { const r = indexedDB.open('emuse_audioguide_files'); r.onsuccess = () => ok(r.result); }); const s = db.objectStoreNames[0]; return new Promise((ok) => { const r = db.transaction(s).objectStore(s).getAll(); r.onsuccess = () => ok(Math.max(...r.result.filter((x: any) => /audio/.test(x.blob.type)).map((x: any) => x.blob.size))); }); });
  expect(size).toBeLessThan(300000);

  await page.click('#publish');
  const [guide] = await Promise.all([page.waitForEvent('download'), page.click('#publish-html')]);
  const out = test.info().outputPath('guide.html');
  await guide.saveAs(out);
  const visitor = await context.newPage();
  await visitor.goto('file://' + out);
  expect(await visitor.evaluate(() => 'script' in (window as any).__EMBEDDED_PROJECT__)).toBe(false);
  await page.click('#publish-close');
  await page.click('#undo-action');
  expect((await saved(page)).audioTracks.filter((t: any) => t.clip).every((t: any) => t.type === 'tts')).toBe(true);
});

test('every language gets its own recordings, from names or folders', async ({ page }) => {
  await page.goto('/editor.html');
  await page.click('#example-shepherds');
  await expect(page.locator('#simple-voice')).toHaveValue(/^natural:/);
  await page.click('#simple-view .rec-open');
  const before = await saved(page);
  await page.setInputFiles('#rec-files', [studio('en-01.wav', 14), studio('it-01.wav', 16), studio('IT_02_v3.wav', 9), studio('fr-99.wav', 2)]);
  await expect(page.locator('#rec-apply')).toHaveText('Add 3 recordings to the guide');
  await expect(page.locator('#rec-status')).toContainText('Not used: fr-99.wav');
  await page.click('#rec-apply');
  await expect(page.locator('#rec-status')).toContainText('3 recordings added');
  const p = await saved(page), own = (l: string) => p.languages[l].audioTracks.filter((t: any) => t.clip && !t.natural).map((t: any) => t.duration);
  expect(p.metadata.language).toBe('en');
  expect(own('en')).toHaveLength(1);
  expect(own('it')).toHaveLength(2);
  expect(own('fr')).toHaveLength(0);
  expect(p.languages.fr.timing).toEqual(before.languages.fr.timing);
  for (const l of ['en', 'it']) for (const c of p.languages[l].timing.clips) {
    const t = p.languages[l].audioTracks.find((x: any) => x.clip === c.id);
    expect(Math.abs(t.start - c.start)).toBeLessThan(0.5);
  }
});

test('a file for the wrong part is noticed, can be changed, and a broken one is named', async ({ page }) => {
  await write(page, `${'This is quite a long text about the garden of the palace. '.repeat(5)}\n\nShort one here.`);
  await page.click('#simple-view .rec-open');
  await page.setInputFiles('#rec-files', [studio('1.wav', 1), studio('2.wav', 15), { name: '3.wav', mimeType: 'audio/wav', buffer: Buffer.from('nothing') }, { ...studio('4.wav', 0), name: '4.wav' }]);
  await expect(rows(page).nth(0)).toContainText('is it the right file?');
  await expect(rows(page).nth(1)).toContainText('is it the right file?');
  await expect(page.locator('#rec-status')).toContainText('3.wav: it could not be read');
  await expect(page.locator('#rec-status')).toContainText('4.wav: there is only silence');
  await rows(page).nth(0).locator('select').selectOption({ label: '2.wav' });
  await rows(page).nth(1).locator('select').selectOption({ label: '1.wav' });
  await expect(page.locator('.rec-warn:visible')).toHaveCount(0);
  await rows(page).nth(1).locator('button').click();
  await expect(rows(page).nth(1).locator('button')).toHaveText('Stop');
  await expect(rows(page).nth(1).locator('button')).toHaveText('Listen'); // it ends by itself
});

test('names are understood however the studio writes them', async ({ page }) => {
  await page.goto('/player.html');
  const match = (paths: string[], langs: [string, string, number][] = [['en', 'English', 3]]) => page.evaluate(async ([p, l]) => {
    const { matchNames } = await import('/recordings.js' as any);
    return matchNames(p, (l as any).map(([code, name, count]: any) => ({ code, name, count })), (l as any)[0][0]).map((m: any) => `${m.lang}${m.n}`);
  }, [paths, langs] as const);
  expect(await match(['01.wav', 'part 2.mp3', 'Track_03_final.wav'])).toEqual(['en1', 'en2', 'en3']);
  expect(await match(['Museum 2 session 24 - 1.wav', 'Museum 2 session 24 - 3.wav'])).toEqual(['en1', 'en3']);
  expect(await match(['b.wav', 'a.wav', 'c.wav'])).toEqual(['en2', 'en1', 'en3']);
  expect(await match(['b.wav', 'a.wav'])).toEqual(['ennull', 'ennull']);
  const two: [string, string, number][] = [['en', 'English', 3], ['it', 'Italiano', 3]];
  expect(await match(['it-01.wav', '02_en.wav', 'Italiano/03.wav', 'Vaso IT 2 take 3.wav', '3.wav'], two)).toEqual(['it1', 'en2', 'it3', 'it2', 'en3']);
});
