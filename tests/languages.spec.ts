import { test, expect, Page } from '@playwright/test';

// studio.py is faked: a "voice" is a WAV as long as the text asks for, a "translation" is the text in capitals.
const wav = (seconds: number) => {
  const size = Math.round(seconds * 8000), b = Buffer.alloc(44 + size, 128);
  b.write('RIFF', 0); b.writeUInt32LE(36 + size, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28);
  b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(size, 40);
  return b;
};
const lengths: Record<string, number> = { 'one two three.': 2, 'four five six.': 6, 'seven eight.': 2, 'ONE TWO THREE.': 5, 'FOUR FIVE SIX.': 3, 'SEVEN EIGHT.': 2 };
type Asked = { voice: string; lang: string; text: string };
async function fakeStudio(page: Page, translator: string | null = 'model') {
  const asked: Asked[] = [];
  await page.route('**/api/studio', (r) => r.fulfill({ json: { translator, voices: [
    { id: 'en-woman', label: 'woman', lang: 'en' }, { id: 'it-man', label: 'man', lang: 'it' }] } }));
  await page.route('**/api/speak', (r) => {
    const body = r.request().postDataJSON();
    asked.push(body);
    return r.fulfill({ contentType: 'audio/wav', body: wav(lengths[body.text] ?? 2) });
  });
  await page.route('**/api/translate', (r) => r.fulfill({ json: { texts: r.request().postDataJSON().texts.map((t: string) => t.toUpperCase()) } }));
  return asked;
}

const w = (text: string, start: number, end: number) => text.split(' ').map((word, i, all) => {
  const step = (end - start) / all.length;
  return { word, start: start + i * step, end: start + (i + 1) * step };
});
const clip = (id: string, text: string, start: number, end: number) => ({ id, text, start, end });
const list = [clip('a', 'one two three.', 0, 3), clip('b', 'four five six.', 4, 7), clip('c', 'seven eight.', 8, 10)];
const kf = (time: number) => ({ time, x: 50, y: 50, zoom: 2, type: 'circle', effect: 'none', points: [] });
const project = {
  version: 1,
  metadata: { title: 'Guide', artist: 'Someone', language: 'en', description: 'About' },
  audioTracks: [{ id: 'm', name: 'Main', src: 'silence:12', start: 0, volume: 1 },
    ...list.map((c) => ({ id: `v-${c.id}`, clip: c.id, type: 'tts', ttsText: c.text, start: c.start, duration: c.end - c.start })),
    { id: 'bg', name: 'Music', src: 'park-ambience.mp3', start: 8, duration: 2 }],
  mediaCues: [{ id: 'p', type: 'image', label: 'Art', src: 'carmignano.png', start: 0, end: 30 }],
  textCues: [{ id: 't', text: 'Label', start: 8, end: 9 }],
  timing: { words: list.flatMap((c) => w(c.text, c.start, c.end)), clips: list.map((c) => ({ id: c.id, start: c.start, end: c.end, count: c.text.split(' ').length })) },
  annotations: [{ name: 'L', keyframes: [kf(4), kf(6.8), kf(8), kf(10)] }],
};
async function openProject(page: Page, data: unknown = project) {
  await page.goto('/editor.html');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('emuse_audioguide_autosave'))).not.toBeNull();
  await page.setInputFiles('#import-file', { name: 'p.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
  await expect(page.locator('#meta-title')).toHaveValue('Guide');
  await expect(page.locator('#natural-hint')).toHaveClass(/hidden/);
}
const saved = async (page: Page) => {
  await page.waitForTimeout(500);
  return page.evaluate(() => JSON.parse(localStorage.getItem('emuse_audioguide_autosave')!));
};
const done = (page: Page) => expect(page.locator('#lang-add')).toBeEnabled();
const starts = (p: any) => p.timing.clips.map((c: any) => c.start);
const times = (p: any) => p.annotations[0].keyframes.map((k: any) => k.time);

test('natural voices replace the device voice, and everything waits for a longer clip', async ({ page }) => {
  const asked = await fakeStudio(page);
  await openProject(page);
  await page.click('.tab-btn[data-tab="script"]');
  await expect(page.locator('#script-voice')).toHaveValue('natural:en-woman');
  await page.click('#script-voice-all');
  await done(page);
  const p = await saved(page);
  expect(asked.map((a) => [a.voice, a.lang, a.text])).toEqual(list.map((c) => ['en-woman', 'en', c.text]));
  const voices = p.audioTracks.filter((t: any) => t.clip);
  expect(voices.map((t: any) => [t.type, t.natural, t.duration])).toEqual([[undefined, 'en-woman', 2], [undefined, 'en-woman', 6], [undefined, 'en-woman', 2]]);
  expect(voices[0].src).toMatch(/^stored-file:/);
  // The second clip is 6 s instead of 3: what follows moves 2.3 s, and an effect near its end stays near its end.
  expect(starts(p)).toEqual([0, 4, 10.3]);
  expect(times(p)).toEqual([4, 9.6, 10.3, 12.3]);
  expect([p.textCues[0].start, p.audioTracks.find((t: any) => t.id === 'bg').start]).toEqual([10.3, 10.3]);

  // New text gets a new voice.
  const box = page.locator('#script-list .cue-card').nth(2).locator('textarea');
  await box.fill('nine ten.');
  await box.blur();
  await done(page);
  expect(asked.at(-1)!.text).toBe('nine ten.');
});

test('a guide becomes a guide in two languages that share the effects', async ({ page, context }) => {
  const asked = await fakeStudio(page);
  await openProject(page);
  await expect(page.locator('#lang-chips button')).toHaveText(['English', '+ Add language']);
  await page.click('#lang-add');
  await expect(page.locator('#flow-steps li')).toHaveCount(4);
  await expect(page.locator('.tabs')).toBeHidden();
  await expect(page.locator('#tr-start')).toBeDisabled();
  await page.check('[name="tr-lang"][value="it"]');
  await page.click('#tr-start');
  await expect(page.locator('.tr-text')).toHaveCount(7); // title, artist, description, text on screen, three clips
  await page.locator('.tr-text').first().fill('Guida');
  await page.click('#flow-to-voice');
  await expect(page.locator('#flow-steps [aria-current]')).toContainText('Voice');
  await expect(page.locator('#tr-voice')).toHaveValue('natural:it-man');
  await page.click('#tr-create');
  await expect(page.locator('#flow-ready')).toContainText('Italiano is ready');
  await page.click('#flow-done');
  await expect(page.locator('#lang-chip-it')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#lang-chip-en')).toHaveText('English (original)');
  await expect(page.locator('#meta-title')).toHaveValue('Guida');
  expect(asked.map((a) => [a.voice, a.lang, a.text])).toEqual(list.map((c) => ['it-man', 'it', c.text.toUpperCase()]));

  const p = await saved(page);
  expect(Object.values(p.languages).map((l: any) => l.label)).toEqual(['English', 'Italiano']);
  // Italian takes 5, 3 and 2 s instead of 3, 3 and 2: it keeps the pauses, at its own pace, and English stays as it was.
  expect(starts(p.languages.it)).toEqual([0, 6, 10]);
  expect(starts(p.languages.en)).toEqual([0, 4, 8]);
  expect(times(p)).toEqual([6, 8.8, 10, 12]);
  expect(p.languages.en.audioTracks.filter((t: any) => t.clip).map((t: any) => [t.ttsText, t.start])).toEqual([['one two three.', 0], ['four five six.', 4], ['seven eight.', 8]]);
  expect(p.languages.en.textCues[0]).toMatchObject({ text: 'Label', start: 8 });
  expect(p.languages.it.textCues[0]).toMatchObject({ text: 'LABEL', start: 10 });
  expect(p.languages.it.audioTracks.filter((t: any) => t.src === 'park-ambience.mp3')).toHaveLength(1);

  // The published page has both languages, with the voices inside it.
  const [file] = await Promise.all([page.waitForEvent('download'), (async () => { await page.click('#publish'); await page.click('#publish-html'); })()]);
  const path = test.info().outputPath('guide.html');
  await file.saveAs(path);
  const visitor = await context.newPage();
  await visitor.addInitScript(() => {
    const started = new Set<HTMLMediaElement>(), play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () { started.add(this); return play.call(this); };
    (window as any).heard = () => [...started].filter((el) => !el.paused && !el.muted).map((el) => Math.round(el.duration)); // sounding now
  });
  await visitor.goto('file://' + path);
  await expect(visitor.locator('#artwork-title')).toHaveText('Guide'); // the original, though Italian is open in the editor
  expect(await visitor.evaluate(() => (window as any).annotations[0].keyframes.map((k: any) => k.time))).toEqual([4, 6.8, 8, 10]);
  await visitor.selectOption('#lang-select', 'it');
  await expect(visitor.locator('#artwork-title')).toHaveText('Guida');
  await expect(visitor.locator('.word').first()).toHaveText('ONE ');
  await visitor.evaluate(() => (window as any).player.seek(6));
  await visitor.click('.em-play');
  await expect.poll(() => visitor.evaluate(() => (window as any).heard())).toContain(3);
  await visitor.evaluate(() => { (window as any).player.pause(); (window as any).player.seek(7.5); });
  await visitor.selectOption('#lang-select', 'en');
  await expect(visitor.locator('#artwork-title')).toHaveText('Guide');
  // Same sentence, and effects at the English times.
  await expect.poll(() => visitor.evaluate(() => (window as any).player.currentTime)).toBeCloseTo(5.5, 1);
  expect(await visitor.evaluate(() => (window as any).annotations[0].keyframes.map((k: any) => k.time))).toEqual([4, 6.8, 8, 10]);
  await expect(visitor.locator('#subtitle-container .active')).toHaveText('five ');

  // And the language can be taken out again.
  await page.click('#publish-close');
  page.on('dialog', (d) => d.accept());
  await page.click('#lang-remove');
  await expect(page.locator('#meta-title')).toHaveValue('Guide');
  expect(Object.keys((await saved(page)).languages)).toEqual(['en']);
});

test('without automatic translation the texts can be typed in', async ({ page }) => {
  await fakeStudio(page, null);
  await page.addInitScript(() => { delete (window as any).Translator; });
  await openProject(page);
  await page.click('#lang-add');
  await page.check('[name="tr-lang"][value="pl"]');
  await expect(page.locator('#tr-who')).toContainText('Nothing here can translate into');
  await page.click('#tr-start');
  await expect(page.locator('#flow-check')).toContainText('Write the 7 texts below');
  const boxes = page.locator('.tr-text');
  await page.click('#flow-to-voice');
  await expect(page.locator('#studio-status')).toContainText('7 texts still to translate');
  for (let i = 0; i < 7; i++) await boxes.nth(i).fill(`tekst ${i}`);
  await page.click('#flow-to-voice');
  await page.selectOption('#tr-voice', { index: 0 }); // the device voice: no natural one speaks Polish
  await page.click('#tr-create');
  const p = await saved(page);
  expect(p.metadata.language).toBe('pl');
  expect(p.audioTracks.filter((t: any) => t.clip).map((t: any) => [t.type, t.ttsText])).toEqual([['tts', 'tekst 4'], ['tts', 'tekst 5'], ['tts', 'tekst 6']]);
});

test('a voice that cannot be made says so and leaves the guide as it was', async ({ page }) => {
  await fakeStudio(page);
  await page.route('**/api/speak', (r) => r.fulfill({ status: 500, json: { error: 'no model' } }));
  await openProject(page);
  const before = await saved(page);
  await page.click('.tab-btn[data-tab="script"]');
  await page.click('#script-voice-all');
  await expect(page.locator('#studio-status')).toContainText('no model');
  await done(page);
  expect((await saved(page)).audioTracks).toEqual(before.audioTracks);
});

test('after the original changes, the translation says what to update and only that is redone', async ({ page }) => {
  const asked = await fakeStudio(page);
  await openProject(page);
  await page.click('#lang-add');
  await page.check('[name="tr-lang"][value="it"]');
  await page.click('#tr-start');
  await page.click('#flow-to-voice');
  await page.click('#tr-create');
  await expect(page.locator('#flow-ready')).toContainText('ready');
  await page.click('#flow-done');
  await expect(page.locator('#lang-note')).toContainText('up to date');

  // In the original: one clip rewritten, one deleted, one added, and a new title.
  await page.click('#lang-chip-en');
  await page.click('.tab-btn[data-tab="info"]');
  await page.fill('#meta-title', 'Tour');
  await page.click('.tab-btn[data-tab="script"]');
  const cards = page.locator('#script-list .cue-card');
  await cards.nth(1).locator('textarea').fill('new words here.');
  await cards.nth(1).locator('textarea').blur();
  await cards.nth(2).locator('.sc-del').click();
  await page.selectOption('#script-voice', 'none');
  await page.fill('#script-text', 'the end.');
  await page.click('#script-add-end');
  await expect(page.locator('#lang-chip-it .badge')).toHaveText('4 to update');

  await page.click('#lang-chip-it');
  asked.length = 0;
  await page.click('#lang-update');
  await expect(page.locator('#flow-steps li')).toHaveCount(3);
  await expect(page.locator('.tr-text')).toHaveCount(3);
  await expect(page.locator('.tr-drop')).toBeChecked();
  await page.locator('.keep').first().click(); // the title may stay
  await page.click('#flow-to-voice');
  await expect(page.locator('#tr-voice')).toHaveValue('natural:it-man');
  await page.click('#tr-create');
  await expect(page.locator('#flow-ready')).toContainText('up to date');
  expect(asked.map((a) => a.text)).toEqual(['NEW WORDS HERE.', 'THE END.']);
  await page.click('#flow-done');
  await expect(page.locator('.badge')).toHaveCount(0);
  await expect(page.locator('#meta-title')).toHaveValue('GUIDE');
  const it = (await saved(page)).languages.it;
  expect(it.timing.words.map((x: any) => x.word).join(' ')).toBe('ONE TWO THREE. NEW WORDS HERE. THE END.');
  expect(it.audioTracks.filter((t: any) => t.clip)).toHaveLength(3);

  // It survives a reload.
  await page.reload();
  await expect(page.locator('#lang-note')).toContainText('up to date');
});

test('the Shepherds demo loads with its three languages and voices, and Undo brings the old guide back', async ({ page }) => {
  await fakeStudio(page);
  await openProject(page);
  await saved(page);
  await page.click('#load-shepherds');
  await expect(page.locator('#meta-title')).toHaveValue('Adoration of the Shepherds');
  await page.click('#undo-action');
  await expect(page.locator('#meta-title')).toHaveValue('Guide');
  await page.click('#redo-action');
  await expect(page.locator('#meta-title')).toHaveValue('Adoration of the Shepherds');
  await expect(page.locator('#lang-chips button')).toHaveText(['English (original)', 'Italiano', 'Français', '+ Add language']);
  await expect(page.locator('.tl-clip.type-voice')).toHaveCount(7);
  await page.click('#lang-chip-fr');
  await expect(page.locator('#lang-note')).toContainText('up to date');
  await page.click('#lang-chip-en');
  const p = await saved(page);
  const files = Object.values(p.languages).flatMap((l: any) => l.audioTracks.filter((t: any) => t.clip).map((t: any) => t.src));
  expect(new Set(files).size).toBe(21);
  for (const f of files) expect((await page.request.get('/' + f)).status(), f).toBe(200);
});

test.describe('in the simple view', () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test('one choice gives every part a voice, and a second language keeps what each part points at', async ({ page }) => {
    const asked = await fakeStudio(page);
    await page.goto('/editor.html');
    await expect(page.locator('#simple-voice')).toHaveValue('natural:en-woman');
    await page.setInputFiles('#picture-file', 'carmignano.png');
    await expect(page.locator('#artwork-image-bg')).toBeVisible();
    await page.fill('#simple-text', 'one two three.\n\nfour five six.');
    await page.click('#simple-add');
    await done(page);
    expect(asked.map((a) => [a.voice, a.text])).toEqual([['en-woman', 'one two three.'], ['en-woman', 'four five six.']]);
    const part = page.locator('.part').nth(1);
    await part.locator('.p-point').click();
    const box = (await page.locator('#artwork-stage').boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await part.locator('.p-done').click();

    await page.click('#lang-add');
    await expect(page.locator('#simple-view')).toBeHidden();
    await page.check('[name="tr-lang"][value="it"]');
    await page.click('#tr-start');
    await page.click('#flow-to-voice');
    await page.click('#tr-create');
    await expect(page.locator('#flow-ready')).toContainText('Italiano is ready');
    await page.click('#flow-fix');
    await expect(part.locator('textarea')).toHaveValue('FOUR FIVE SIX.');
    await expect(part.locator('.p-point')).toHaveText('✓ Points at it');
    await expect(page.locator('.part').nth(0).locator('.p-point')).toHaveText('Point at it');
    await expect(page.locator('#simple-voice')).toHaveValue('natural:it-man');

    // Nobody, and back again.
    await page.selectOption('#simple-voice', 'none');
    await expect(page.locator('.part').nth(0).locator('.p-name')).toContainText('no voice yet');
    await page.selectOption('#simple-voice', 'natural:it-man');
    await done(page);
    expect(asked.at(-1)).toMatchObject({ voice: 'it-man', text: 'FOUR FIVE SIX.' });
  });
});

test('the wizard says who translates, and the text can be written by hand instead', async ({ page }) => {
  await fakeStudio(page);
  let asked = 0;
  page.on('request', (r) => { if (r.url().includes('/api/translate')) asked++; });
  await openProject(page);
  await page.click('#lang-add');
  await expect(page.locator('#tr-manual')).toBeHidden();
  await page.check('[name="tr-lang"][value="it"]');
  await expect(page.locator('#tr-who')).toContainText('on this computer');
  await page.click('#tr-manual');
  await expect(page.locator('#flow-check')).toContainText('Write the 7 texts below in Italiano');
  await expect(page.locator('#studio-status')).toBeHidden();
  await expect(page.locator('.tr-text').first()).toHaveValue('');
  expect(asked).toBe(0);
  await page.locator('.tr-text').first().fill('Guida');
  await page.click('#flow-back-1');
  await page.click('#tr-manual'); // nothing is lost by going back
  await expect(page.locator('.tr-text').first()).toHaveValue('Guida');
  await page.click('#flow-back-1');
  page.once('dialog', (d) => d.accept());
  await page.click('#tr-start');
  await expect(page.locator('.tr-text').first()).toHaveValue('GUIDE');
});

test('where nothing can translate, the wizard says so before starting', async ({ page }) => {
  await fakeStudio(page, null);
  await page.addInitScript(() => { delete (window as any).Translator; });
  await openProject(page);
  await page.click('#lang-add');
  await page.check('[name="tr-lang"][value="pl"]');
  await expect(page.locator('#tr-start')).toHaveText('Write the Polski text');
  await expect(page.locator('#tr-who')).toContainText('you write the text yourself');
  await expect(page.locator('#tr-manual')).toBeHidden();
});

test('the wizard says who translates before it can start, even if the browser never answers', async ({ page }) => {
  await fakeStudio(page, null);
  await page.addInitScript(() => { (window as any).Translator = { availability: () => new Promise(() => {}) }; });
  await openProject(page);
  await page.click('#lang-add');
  await expect(page.locator('#tr-who')).toContainText('not sent to a website');
  await page.check('[name="tr-lang"][value="pl"]');
  await expect(page.locator('#tr-who')).toContainText('Checking');
  await expect(page.locator('#tr-start')).toBeDisabled();
  await expect(page.locator('#tr-start')).toHaveText('Write the Polski text', { timeout: 7000 });
  await expect(page.locator('#tr-start')).toBeEnabled();
});
