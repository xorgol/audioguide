import { test, expect, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const word = (w: string, start: number, end: number) => ({ word: w, start, end });
// Three sentences in demo.mp3, at 1-3 s, 5-7 s and 9-11 s.
const words = [1, 5, 9].flatMap((t, i) => ['Frase', 'numero', `${'abc'[i]}.`].map((w, k) => word(w, t + k * 0.7, t + k * 0.7 + 0.6)));
const project = {
  version: 1,
  metadata: { title: 'Prova', artist: 'A', language: 'it' },
  audioTracks: [{ id: 'a', name: 'main', src: 'demo.mp3', start: 0, volume: 0.6 }],
  mediaCues: [{ id: 'm', type: 'image', label: 'Art', src: 'carmignano.png', start: 0, end: 20 }],
  textCues: [],
  timing: { words },
  annotations: [],
};

// Speech is faked: headless browsers have no voices.
const fakeSpeech = () => {
  (window as any).spoken = [];
  window.speechSynthesis.speak = (u) => { (window as any).spoken.push(u.text); };
};
async function openEditor(page: Page, data?: unknown) {
  await page.addInitScript(fakeSpeech);
  await page.goto('/editor.html');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('emuse_audioguide_autosave'))).not.toBeNull();
  if (data) {
    await page.setInputFiles('#import-file', { name: 'p.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
    await expect(page.locator('#meta-title')).toHaveValue('Prova');
  }
  await page.click('.tab-btn[data-tab="script"]');
}
const saved = async (page: Page) => {
  await page.waitForTimeout(500);
  return page.evaluate(() => JSON.parse(localStorage.getItem('emuse_audioguide_autosave')!));
};
async function newProject(page: Page) {
  await openEditor(page);
  page.on('dialog', (d) => d.accept());
  await page.click('#my-guides');
  await page.click('#new-project');
}
const clip = (page: Page, n: number) => page.locator('.tl-clip.type-voice').nth(n);
const card = (page: Page, n: number) => page.locator('#script-list .cue-card').nth(n);
async function drag(page: Page, n: number, seconds: number) {
  const b = (await clip(page, n).boundingBox())!;
  await page.mouse.move(b.x + 5, b.y + 8);
  await page.mouse.down();
  await page.keyboard.down('Shift');
  await page.mouse.move(b.x + 5 + seconds * 14, b.y + 8, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
}
const starts = (p: any) => p.timing.clips.map((c: any) => Math.round(c.start));

test('the preview shows the subtitles of the recording', async ({ page }) => {
  await openEditor(page, project);
  const subtitle = page.locator('#subtitle-preview');
  await expect(subtitle).toBeHidden();
  await card(page, 1).locator('.sc-jump').click();
  await expect(subtitle).toContainText('Frase numero b.');
  await expect(subtitle.locator('.active')).toHaveText('Frase ');
});

test('written narration becomes clips that are spoken and subtitled in order', async ({ page, context }) => {
  await newProject(page);
  await page.fill('#script-text', 'Benvenuti nel giardino.\n\nQuesto è il grande vaso !\nArrivederci a tutti.');
  await page.click('#script-add-end');
  await expect(page.locator('.tl-clip.type-voice')).toHaveCount(3);
  await expect(page.locator('#script-text')).toHaveValue('');
  const p = await saved(page);
  expect(p.audioTracks[0].src).toMatch(/^silence:\d+$/);
  expect(p.audioTracks.slice(1).map((t: any) => [t.type, t.ttsText])).toEqual([
    ['tts', 'Benvenuti nel giardino.'], ['tts', 'Questo è il grande vaso\u00a0!'], ['tts', 'Arrivederci a tutti.']]);
  const clips = p.timing.clips;
  expect(clips[1].start).toBeGreaterThan(clips[0].end);
  expect(+p.audioTracks[0].src.slice(8)).toBeGreaterThan(clips[2].end);

  // The published page plays it, with no recording at all.
  const player = await context.newPage();
  await player.addInitScript(fakeSpeech);
  await player.addInitScript((proj) => { (window as any).__EMBEDDED_PROJECT__ = proj; }, p);
  await player.goto('/player.html');
  await expect.poll(() => player.evaluate(() => (window as any).player.duration)).toBeGreaterThan(clips[2].end);
  await player.evaluate((t) => { (window as any).player.seek(t); (window as any).player.play(); }, clips[1].start - 0.4);
  await expect.poll(() => player.evaluate(() => (window as any).spoken)).toContain('Questo è il grande vaso\u00a0!');
  await expect(player.locator('#subtitle-container')).toContainText('grande vaso');
});

test('Voice Synth adds its subtitles along with the voice', async ({ page, context }) => {
  await newProject(page);
  const add = async (rate: string) => {
    await page.click('.tab-btn[data-tab="audio"]');
    await page.fill('#tts-text', 'Questi sono i risultati di un test sul riconoscimento dei colori');
    await page.fill('#tts-rate', rate);
    await page.click('#tts-add');
  };
  await add('1');
  await expect(page.locator('#subtitle-preview')).toContainText('Questi sono');
  await add('2'); // the playhead is still on the first one: this goes after it
  await expect(page.locator('.tl-clip.type-voice')).toHaveCount(2);
  const p = await saved(page);
  const [a, b] = p.timing.clips, [, va, vb] = p.audioTracks;
  expect(p.timing.words.slice(0, a.count).map((w: any) => w.word).join(' ')).toBe(va.ttsText);
  expect([va.clip, vb.clip, va.rate, vb.rate]).toEqual([a.id, b.id, 1, 2]);
  expect(b.start).toBeGreaterThan(a.end);
  expect(b.end - b.start).toBeCloseTo((a.end - a.start) / 2, 1);

  // Changing the text keeps the speed.
  await page.click('.tab-btn[data-tab="script"]');
  await card(page, 1).locator('textarea').fill('Questi sono i risultati di un test sul riconoscimento dei suoni!');
  await card(page, 1).locator('textarea').blur();
  const after = await saved(page);
  expect(after.audioTracks[2].rate).toBe(2);
  expect(after.audioTracks[2].duration).toBeCloseTo((a.end - a.start) / 2, 1);

  const player = await context.newPage();
  await player.addInitScript((proj) => { (window as any).__EMBEDDED_PROJECT__ = proj; }, after);
  await player.goto('/player.html');
  await expect(player.locator('#subtitle-container')).toContainText('Questi sono i risultati');
});

test('editing the text keeps voice and subtitles together', async ({ page }) => {
  await newProject(page);
  await page.fill('#script-text', 'Uno due.\nTre quattro.');
  await page.click('#script-add-end');
  const before = await saved(page);
  await card(page, 0).locator('textarea').fill('Uno due, e poi una frase molto più lunga di quella che stava scritta qui prima.');
  await card(page, 0).locator('textarea').blur();
  const p = await saved(page);
  expect(p.audioTracks[1].ttsText).toContain('molto più lunga');
  expect(p.timing.words.map((w: any) => w.word).join(' ')).toContain('molto più lunga di quella');
  expect(p.audioTracks[1].duration).toBeCloseTo(p.timing.clips[0].end - p.timing.clips[0].start, 1);
  expect(p.timing.clips[1].start).toBeGreaterThan(before.timing.clips[1].start); // moved out of the way
  expect(p.audioTracks[2].start).toBe(p.timing.clips[1].start);
});

test('moving a clip of a recording moves its sound and its subtitles', async ({ page }) => {
  await openEditor(page, project);
  let asked = 0;
  page.on('dialog', (d) => { asked++; return d.accept(); });
  await drag(page, 0, 11); // first sentence after the third
  const p = await saved(page);
  expect(asked).toBe(1);
  expect(starts(p)).toEqual([5, 9, 12]);
  expect(p.timing.words.map((w: any) => w.word).filter((w: string) => w.endsWith('.'))).toEqual(['b.', 'c.', 'a.']);
  expect(p.audioTracks[0].src).toMatch(/^silence:/);
  const moved = p.audioTracks.find((t: any) => t.clip === p.timing.clips[2].id);
  expect([moved.src, moved.volume]).toEqual(['demo.mp3', 0.6]);
  expect(moved.start - moved.trimStart).toBeCloseTo(11, 1);

  // Heard at the new place: the piece of the recording that was at the old one.
  await page.evaluate(() => {
    (window as any).heard = [];
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () { if (!this.muted) (window as any).heard.push(this); return play.call(this); };
  });
  await card(page, 2).locator('.sc-jump').click();
  await page.click('.em-play');
  await expect.poll(() => page.evaluate(() => (window as any).heard.filter((e: any) => e.src.endsWith('demo.mp3')).map((e: any) => !e.paused && e.currentTime > 0.7 && e.currentTime < 3.5))).toEqual([true]);

  await page.click('#undo-action');
  expect(starts(await saved(page))).toEqual([1, 5, 9]);
  expect((await saved(page)).audioTracks).toHaveLength(1);
});

test('refusing to cut the recording leaves everything as it was', async ({ page }) => {
  await openEditor(page, project);
  const before = await saved(page);
  page.on('dialog', (d) => d.dismiss());
  await drag(page, 1, 6);
  await card(page, 0).locator('.sc-voice').selectOption('device:');
  await page.fill('#script-text', 'Una frase nuova che non ci sta.');
  await card(page, 0).locator('.sc-jump').click();
  await page.click('#script-insert');
  const after = await saved(page);
  expect(after.timing).toEqual(before.timing);
  expect(after.audioTracks).toEqual(before.audioTracks);
  await expect(page.locator('#script-text')).toHaveValue('Una frase nuova che non ci sta.');
});

test('a clip dropped on another pushes the rest along', async ({ page }) => {
  await openEditor(page, project);
  page.on('dialog', (d) => d.accept());
  await drag(page, 2, -5); // third sentence at 4 s, over the second at 5 s
  const p = await saved(page);
  expect(p.timing.words.map((w: any) => w.word).filter((w: string) => w.endsWith('.'))).toEqual(['a.', 'c.', 'b.']);
  for (let i = 1; i < 3; i++) expect(p.timing.clips[i].start).toBeGreaterThan(p.timing.clips[i - 1].end);
});

test('one sentence of a recording can be given to the device voice, split or deleted', async ({ page }) => {
  await openEditor(page, project);
  page.on('dialog', (d) => d.accept());
  await card(page, 1).locator('.sc-voice').selectOption('device:');
  let p = await saved(page);
  expect(p.audioTracks.filter((t: any) => t.clip).map((t: any) => t.type || t.src).sort()).toEqual(['demo.mp3', 'demo.mp3', 'tts']);

  await page.evaluate(() => (document.querySelector('.em-seek') as HTMLInputElement).focus());
  const ruler = (await page.locator('#tl-ruler').boundingBox())!;
  await page.mouse.click(ruler.x + 1.66 * 14, ruler.y + 8);
  await page.click('#script-split');
  p = await saved(page);
  expect(p.timing.clips.map((c: any) => c.count)).toEqual([1, 2, 3, 3]);
  const [a, b] = p.timing.clips.map((c: any) => p.audioTracks.find((t: any) => t.clip === c.id));
  expect(a.start + a.duration).toBeCloseTo(b.start, 1);
  expect(b.trimStart).toBeCloseTo(b.start, 1);

  await card(page, 0).locator('.sc-del').click();
  p = await saved(page);
  expect(p.timing.clips).toHaveLength(3);
  expect(p.audioTracks.some((t: any) => t.id === a.id)).toBe(false);
});

test('a clip can be recorded with the microphone', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext(), osc = ctx.createOscillator(), out = ctx.createMediaStreamDestination();
      osc.connect(out); osc.start();
      return out.stream;
    };
  });
  await newProject(page);
  await page.selectOption('#script-voice', 'none');
  await page.fill('#script-text', 'Da registrare con calma.');
  await page.click('#script-add-end');
  expect((await saved(page)).audioTracks).toHaveLength(1);
  await card(page, 0).locator('.sc-rec').click();
  await expect(card(page, 0).locator('.sc-rec')).toHaveText('Stop');
  await page.waitForTimeout(1500);
  await card(page, 0).locator('.sc-rec').click();
  await expect(card(page, 0).locator('.sc-voice')).toHaveValue('recording');
  const p = await saved(page);
  expect(p.audioTracks[1].src).toMatch(/^stored-file:/);
  expect(p.timing.clips[0].end - p.timing.clips[0].start).toBeCloseTo(p.audioTracks[1].duration, 1);
  expect(p.audioTracks[1].duration).toBeGreaterThan(1.2);
  await page.reload();
  await page.click('.tab-btn[data-tab="script"]');
  await expect(card(page, 0).locator('.sc-voice')).toHaveValue('recording');
});

test('the Script tab has no accessibility violations', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 2400 }); // tall, so that no field is half under the bar at the bottom
  await openEditor(page, project);
  await card(page, 0).locator('.sc-jump').click();
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target.join(' '))])).toEqual([]);
});

test.describe('demo', () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test('shows its subtitles and narration in every language', async ({ page }) => {
    await page.goto('/editor.html');
    await page.click('#example-garden');
    await expect.poll(() => page.locator('.tl-clip.type-voice').count()).toBeGreaterThan(15);
    await page.click('#view-toggle');
    await page.click('.tab-btn[data-tab="info"]');
    for (const [lang, text] of [['en', 'Hello!'], ['fr', 'Bonjour'], ['it', 'Ciao!']]) {
      await page.click(`#lang-chip-${lang}`);
      await expect(clip(page, 0)).toContainText(text);
    }
    await page.click('.tab-btn[data-tab="script"]');
    await card(page, 1).locator('.sc-jump').click();
    await expect(page.locator('#subtitle-preview')).toBeVisible();
  });
});
