import { test, expect, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'fs';

// A steady 2 kHz tone, so that loudness on each side can be measured.
const toneFile = (seconds: number) => {
  const rate = 16000, n = seconds * rate, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 2000 * i) / rate)), 44 + i * 2);
  return b;
};
const tone = 'data:audio/wav;base64,' + toneFile(12).toString('base64');
const project = (tracks: any[], extra = {}) => ({
  version: 1, metadata: { title: 'T', artist: 'A', language: 'en' }, audioTracks: tracks, mediaCues: [], textCues: [], annotations: [], ...extra,
});
const silent = { id: 'm', name: 'Main', src: 'silence:12', start: 0, volume: 1 };
const fade = [{ time: 0, gain: 1 }, { time: 4, gain: 1 }, { time: 5, gain: 0.1 }];
const across = [{ time: 0, gain: 1, x: -3, y: 0, z: 0 }, { time: 4, gain: 1, x: -3, y: 0, z: 0 }, { time: 5, gain: 1, x: 3, y: 0, z: 0 }];

// Listen to what reaches the loudspeakers.
async function listenIn(page: Page) {
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect as any;
    AudioNode.prototype.connect = function (this: AudioNode, to: any, ...rest: any[]) {
      if (to instanceof AudioDestinationNode && !(this.context instanceof OfflineAudioContext)) {
        const w = window as any;
        if (!w.ears) {
          const split = this.context.createChannelSplitter(2), bus = this.context.createGain();
          Object.assign(bus, { channelCount: 2, channelCountMode: 'explicit' });
          connect.call(bus, split);
          w.ears = { bus, sides: [0, 1].map((side) => { const a = this.context.createAnalyser(); connect.call(split, a, side); return a; }) };
        }
        connect.call(this, w.ears.bus);
      }
      return connect.call(this, to, ...rest);
    } as any;
  });
}
const loudness = (page: Page): Promise<number[]> => page.evaluate(() => (window as any).ears?.sides.map((a: AnalyserNode) => {
  const d = new Float32Array(2048);
  a.getFloatTimeDomainData(d);
  return Math.sqrt(d.reduce((s, v) => s + v * v, 0) / d.length);
}) ?? [0, 0]);
async function hearAt(page: Page, time: number) {
  await page.evaluate((t) => (window as any).player.seek(t), time);
  await page.waitForTimeout(700);
  return loudness(page);
}
async function openPlayer(page: Page, data: unknown, url = '/player.html') {
  await listenIn(page);
  await page.addInitScript((p) => { (window as any).__EMBEDDED_PROJECT__ = p; }, data as any);
  await page.goto(url);
  await expect(page.locator('#artwork-title')).toHaveText('T');
  await page.click('.em-play');
}
async function openEditor(page: Page, data: unknown) {
  await page.goto('/editor.html');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('emuse_audioguide_autosave'))).not.toBeNull();
  await page.setInputFiles('#import-file', { name: 'p.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
  await expect(page.locator('#meta-title')).toHaveValue('T');
  await page.click('.tab-btn[data-tab="audio"]');
}
const saved = async (page: Page) => { await page.waitForTimeout(500); return page.evaluate(() => JSON.parse(localStorage.getItem('emuse_audioguide_autosave')!)); };
const card = (page: Page, i: number) => page.locator('#audio-track-list .cue-card').nth(i);

test('a track gets quieter', async ({ page }) => {
  await openPlayer(page, project([silent, { id: 'a', src: tone, start: 0, volume: 0.5, keyframes: fade }]));
  const [loud] = await hearAt(page, 1), [quiet] = await hearAt(page, 6);
  expect(loud).toBeCloseTo((8000 / 32768) * Math.SQRT1_2 * 0.5, 2);
  expect(quiet / loud).toBeCloseTo(0.1, 1);
});

test('a sound placed in space is heard from its side, and quieter from further away', async ({ page }) => {
  await openPlayer(page, project([silent, { id: 'a', src: tone, start: 0, spatial: true, keyframes: across }]));
  const [l1, r1] = await hearAt(page, 1), [l2, r2] = await hearAt(page, 6);
  expect(l1).toBeGreaterThan(r1 * 1.5);
  expect(r2).toBeGreaterThan(l2 * 1.5);
  await page.evaluate(() => { const k = (window as any).__EMBEDDED_PROJECT__; k.audioTracks[1].keyframes.forEach((f: any) => { f.x = 12; }); });
  const [, far] = await hearAt(page, 6.2);
  expect(far).toBeLessThan(r2 * 0.5);
});

test('the main narration follows its keyframes, and stops with the player', async ({ page }) => {
  await openPlayer(page, project([{ id: 'a', src: tone, start: 0, keyframes: fade }]));
  const [loud] = await hearAt(page, 1), [quiet] = await hearAt(page, 6);
  expect(loud).toBeGreaterThan(0.1);
  expect(quiet / loud).toBeCloseTo(0.1, 1);
  expect(await page.evaluate(() => (window as any).player.audio.muted)).toBe(true); // heard once, not twice
  await page.click('.em-play');
  await page.waitForTimeout(400);
  expect((await loudness(page))[0]).toBeLessThan(0.001);
});

test('keyframes of the silent main track are for all of the written narration', async ({ page }) => {
  await openPlayer(page, project([{ ...silent, keyframes: fade }, { id: 'v', clip: 'c', src: tone, start: 0, duration: 12 }]));
  const [loud] = await hearAt(page, 1), [quiet] = await hearAt(page, 6);
  expect(loud).toBeGreaterThan(0.1);
  expect(quiet / loud).toBeCloseTo(0.1, 1);
});

test('files of a site that only allows playback still play, at the volume asked for', async ({ page }) => {
  await page.addInitScript(() => {
    const A = window.Audio;
    (window as any).all = [];
    (window as any).Audio = function (s: string) { const a = new A(s); (window as any).all.push(a); return a; };
  });
  await page.route('https://other.example/tone.wav', (r) => (r.request().resourceType() === 'fetch' ? r.abort() : r.fulfill({ contentType: 'audio/wav', body: toneFile(12) })));
  await openPlayer(page, project([silent, { id: 'a', src: 'https://other.example/tone.wav', start: 0, spatial: true, keyframes: fade }]));
  await page.waitForTimeout(500);
  const extra = () => page.evaluate(() => { const a = (window as any).all.find((x: any) => x.src.includes('other')); return [a.paused, +a.volume.toFixed(2)]; });
  await expect.poll(extra).toEqual([false, 1]);
  await page.evaluate(() => (window as any).player.seek(6));
  await expect.poll(extra).toEqual([false, 0.1]);
});

test('files of a site that allows processing get the full treatment', async ({ page }) => {
  await page.route('https://other.example/tone.wav', (r) => r.fulfill({ contentType: 'audio/wav', headers: { 'access-control-allow-origin': '*' }, body: toneFile(12) }));
  await openPlayer(page, project([silent, { id: 'a', src: 'https://other.example/tone.wav', start: 0, spatial: true, pos: { x: 3, y: 0, z: 0 } }]));
  await page.waitForTimeout(1200);
  const [l, r] = await loudness(page);
  expect(r).toBeGreaterThan(0.01);
  expect(r).toBeGreaterThan(l * 1.5);
});

test('keyframes are set in the Audio tab, move with their track, and can be undone', async ({ page }) => {
  await openEditor(page, project([silent, { id: 'a', name: 'Birds', src: tone, start: 2, duration: 12, volume: 1 }]));
  const birds = card(page, 1);
  await birds.locator('summary').click();
  for (const [t, db] of [[3, 0], [6, -20]]) {
    await page.evaluate((x) => (window as any).player.seek(x), t);
    await birds.locator('.sh-add').click();
    await birds.locator(`input[data-key="gain"]`).last().fill(String(db));
    await birds.locator(`input[data-key="gain"]`).last().blur();
  }
  expect((await saved(page)).audioTracks[1].keyframes).toMatchObject([{ time: 3, gain: 1 }, { time: 6, gain: 0.1 }]);
  await expect(page.locator('#tl-lanes .tl-kf.sound')).toHaveCount(2);

  // Place it with the pad: right of the listener.
  await birds.locator('.sh-spatial').check();
  await birds.locator('input[data-key="time"]').first().focus();
  const pad = birds.locator('.sh-pad');
  await pad.scrollIntoViewIfNeeded();
  const b = (await pad.boundingBox())!;
  await page.mouse.click(b.x + b.width * 0.75, b.y + b.height * 0.5);
  let [first, second] = (await saved(page)).audioTracks[1].keyframes;
  expect([first.x, first.y, first.gain]).toEqual([3, 0, 1]);
  expect([second.x ?? 0, second.y ?? 1]).toEqual([0, 1]);

  await birds.locator('.t-start').fill('4');
  await birds.locator('.t-start').blur();
  expect((await saved(page)).audioTracks[1].keyframes.map((k: any) => k.time)).toEqual([5, 8]);

  // Drag a keyframe on the timeline.
  const mark = page.locator('#tl-lanes .tl-kf.sound').nth(1);
  await mark.scrollIntoViewIfNeeded();
  const m = (await mark.boundingBox())!;
  await page.mouse.move(m.x + m.width / 2, m.y + m.height / 2);
  await page.mouse.down();
  await page.keyboard.down('Shift');
  await page.mouse.move(m.x + m.width / 2 + 28, m.y + m.height / 2, { steps: 5 }); // 14 px a second
  await page.mouse.up();
  await page.keyboard.up('Shift');
  expect((await saved(page)).audioTracks[1].keyframes.map((k: any) => k.time)).toEqual([5, 10]);
  await page.click('#undo-action');
  expect((await saved(page)).audioTracks[1].keyframes.map((k: any) => k.time)).toEqual([5, 8]);
  await birds.locator('.sh-del').first().click();
  expect((await saved(page)).audioTracks[1].keyframes).toHaveLength(1);
  const { violations } = await new AxeBuilder({ page }).include('#tab-audio').withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(violations.map((v) => [v.id, v.nodes[0].html])).toEqual([]);
});

test('music turned down for a sentence stays with the sentence, and each language has its own times', async ({ page }) => {
  const words = 'one two three'.split(' ').map((word, i) => ({ word, start: 4 + i, end: 5 + i }));
  await openEditor(page, project([silent, { id: 'a', name: 'Music', src: tone, start: 0, duration: 12, keyframes: [{ time: 4, gain: 0.2 }, { time: 7, gain: 1 }] }],
    { timing: { words, clips: [{ id: 'c', start: 4, end: 7, count: 3 }] } }));
  const clip = page.locator('.tl-clip.type-voice');
  const b = (await clip.boundingBox())!;
  await page.mouse.move(b.x + 10, b.y + b.height / 2);
  await page.mouse.down();
  await page.keyboard.down('Shift');
  await page.mouse.move(b.x + 10 + 28, b.y + b.height / 2, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  const p = await saved(page);
  expect(p.timing.clips[0].start).toBe(6);
  expect(p.audioTracks[1].keyframes.map((k: any) => k.time)).toEqual([6, 9]);
});

test('the WAV mix and the published page contain the changes', async ({ page, context }) => {
  await openEditor(page, project([silent, { id: 'a', name: 'Tone', src: tone, start: 0, spatial: true, keyframes: across }]));
  const [mix] = await Promise.all([page.waitForEvent('download'), page.click('#mix-export-wav')]);
  const wav = readFileSync(await mix.path());
  const rate = wav.readUInt32LE(24), level = (from: number, side: number) => {
    let sum = 0;
    for (let i = 0; i < 4000; i++) sum += (wav.readInt16LE(44 + (Math.round(from * rate) + i) * 4 + side * 2) / 32768) ** 2;
    return Math.sqrt(sum / 4000);
  };
  expect(level(2, 0)).toBeGreaterThan(level(2, 1) * 1.5);
  expect(level(7, 1)).toBeGreaterThan(level(7, 0) * 1.5);

  await page.click('#publish');
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#publish-html')]);
  const path = test.info().outputPath('guide.html');
  await file.saveAs(path);
  const visitor = await context.newPage();
  await listenIn(visitor);
  await visitor.goto('file://' + path); // opened from the disk, as a visitor would
  await expect(visitor.locator('#artwork-title')).toHaveText('T');
  await visitor.click('.em-play');
  const [l, r] = await hearAt(visitor, 1), [l2, r2] = await hearAt(visitor, 6);
  expect(l).toBeGreaterThan(0.01);
  expect(l).toBeGreaterThan(r * 1.5);
  expect(r2).toBeGreaterThan(l2 * 1.5);
});
