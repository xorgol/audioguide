import { test, expect, Page } from '@playwright/test';

const words = (...list: string[]) => ({ words: list.map((word, i) => ({ word, start: i, end: i + 0.9 })) });
const kf = (time: number, extra = {}) => ({ time, x: 50, y: 50, zoom: 1, type: 'circle', effect: 'none', points: [], ...extra });
const project = (extra = {}) => ({
  version: 1,
  metadata: { title: 'T', artist: 'A', language: 'it' },
  audioTracks: [{ id: 'a', src: 'demo.mp3', start: 0 }],
  mediaCues: [], textCues: [], annotations: [], ...extra,
});

async function openPlayer(page: Page, data: unknown) {
  await page.goto('/#project=' + Buffer.from(JSON.stringify(data)).toString('base64url'));
  await expect(page.locator('#artwork-title')).toHaveText('T');
  await expect(page.locator('#transcript-content')).not.toHaveText('Caricamento trascrizione...');
  await expect.poll(() => page.evaluate(() => (window as any).player.duration)).toBeGreaterThan(0);
}
const run = (page: Page, action: string, arg?: number) =>
  page.evaluate(([a, v]) => { (window as any).player[a as string](v); }, [action, arg] as const);

// Records what would be spoken; the test decides when words are reached or speech ends.
async function stubSpeech(page: Page) {
  await page.addInitScript(() => {
    const w = window as any;
    w.spoken = []; w.utterance = null;
    speechSynthesis.speak = (u) => { w.utterance = u; w.spoken.push(u.text); };
    speechSynthesis.cancel = () => { if (w.utterance) { w.spoken.push('(stop)'); w.utterance = null; } };
  });
}
const spoken = (page: Page) => page.evaluate(() => (window as any).spoken);
const speech = [{ id: 'a', src: 'demo.mp3' }, { id: 's', type: 'tts', ttsText: 'uno due tre', rate: 1, start: 0, duration: 60 }];

test('speech stops on pause and carries on from the same word', async ({ page }) => {
  await stubSpeech(page);
  await openPlayer(page, project({ audioTracks: speech }));
  await run(page, 'play');
  await expect.poll(() => spoken(page)).toEqual(['uno due tre']);
  await page.evaluate(() => (window as any).utterance.onboundary?.({ charIndex: 4 }));
  await run(page, 'pause');
  await expect.poll(() => spoken(page)).toEqual(['uno due tre', '(stop)']);
  await run(page, 'play');
  await expect.poll(() => spoken(page)).toEqual(['uno due tre', '(stop)', 'due tre']);
});

test('finished speech is not repeated after a pause, but is after seeking back', async ({ page }) => {
  await stubSpeech(page);
  await openPlayer(page, project({ audioTracks: speech }));
  await run(page, 'seek', 5);
  await run(page, 'play');
  await expect.poll(() => spoken(page)).toEqual(['uno due tre']);
  await page.evaluate(() => { const w = window as any; w.utterance.onend?.(); w.utterance = null; });
  await run(page, 'pause');
  await page.waitForTimeout(150);
  await run(page, 'play');
  await page.waitForTimeout(300);
  expect(await spoken(page)).toEqual(['uno due tre']);
  await run(page, 'pause');
  await page.waitForTimeout(150);
  await run(page, 'seek', 1);
  await run(page, 'play');
  await expect.poll(() => spoken(page)).toEqual(['uno due tre', 'uno due tre']);
});

test('extra audio follows the playback speed', async ({ page }) => {
  await page.addInitScript(() => {
    const Original = window.Audio, w = window as any;
    w.audios = [];
    w.Audio = function (src: string) {
      const a = new Original(src) as any;
      a.seeks = 0; a.addEventListener('seeking', () => a.seeks++);
      w.audios.push(a);
      return a;
    };
  });
  await openPlayer(page, project({ audioTracks: [{ src: 'demo.mp3' }, { src: 'demo.mp3?extra', start: 0 }] }));
  for (let i = 0; i < 3; i++) await page.click('.em-speed'); // 2x
  await run(page, 'play');
  await page.waitForTimeout(2500);
  const [main, extra] = await page.evaluate(() =>
    (window as any).audios.map((a: any) => ({ rate: a.playbackRate, seeks: a.seeks, time: a.currentTime })));
  expect(extra.rate).toBe(2);
  expect(extra.seeks).toBeLessThanOrEqual(2);
  expect(Math.abs(extra.time - main.time)).toBeLessThan(0.5);
});

test('changing language changes narration, transcript and text, keeping position and speed', async ({ page }) => {
  await openPlayer(page, project({
    timing: words('ciao'),
    textCues: [{ text: 'testo', start: 0, end: 100 }],
    languages: {
      it: { title: 'T' },
      en: { title: 'EN', audioTracks: [{ src: 'demo.mp3?en' }], timing: words('hello'), textCues: [] },
      fr: { title: 'FR', audioTracks: [{ src: 'demo.mp3?fr' }] },
    },
  }));
  await expect(page.locator('#text-cue-overlay')).toHaveText('testo');
  await page.click('.em-speed');
  await run(page, 'seek', 30);
  await run(page, 'play');
  await expect.poll(() => page.evaluate(() => (window as any).player.currentTime)).toBeGreaterThan(30);

  await page.selectOption('#lang-select', 'en');
  await expect(page.locator('.word')).toHaveText(['hello ']);
  await expect(page.locator('#text-cue-overlay')).toBeHidden();
  await expect.poll(() => page.evaluate(() => (window as any).player.currentTime)).toBeGreaterThan(30);
  expect(await page.evaluate(() => {
    const a = (window as any).player.audio;
    return [a.src.split('/').pop(), a.paused, a.playbackRate];
  })).toEqual(['demo.mp3?en', false, 1.25]);

  await page.selectOption('#lang-select', 'fr'); // its own narration, no captions
  await expect(page.locator('.word')).toHaveCount(0);
  await page.selectOption('#lang-select', 'it'); // defined by the project itself
  await expect(page.locator('.word')).toHaveText(['ciao ']);
  expect(await page.evaluate(() => (window as any).player.audio.src)).toMatch(/demo\.mp3$/);
});

test('the sample transcript only appears with the sample narration', async ({ page }) => {
  await openPlayer(page, project({ audioTracks: [{ src: 'demo.mp3?other' }] }));
  await expect(page.locator('.word')).toHaveCount(0);
  await expect(page.locator('#transcript-content')).toHaveText('Trascrizione non disponibile.');
  await expect(page.locator('#subtitle-container')).toBeHidden();
  await page.goto('about:blank');
  await openPlayer(page, project());
  expect(await page.locator('.word').count()).toBeGreaterThan(100);
});

test('zoom and blur without a marker end with the last keyframe', async ({ page }) => {
  const zoomed = { type: 'none', zoom: 2, effect: 'blur' };
  await openPlayer(page, project({ annotations: [{ keyframes: [kf(0, zoomed), kf(5, zoomed)] }] }));
  const style = () => page.locator('#artwork-image-bg').evaluate((el) => [el.style.transform.includes('scale(2)'), el.style.filter.includes('blur')]);
  await expect.poll(style).toEqual([true, true]);
  await run(page, 'seek', 20);
  await expect.poll(style).toEqual([false, false]);
});

test('3D camera keyframes reach the model', async ({ page }) => {
  await openPlayer(page, project({
    mediaCues: [{ type: 'model3d', src: 'missing.glb', start: 0, end: 60 }],
    annotations: [{ keyframes: [
      kf(0, { type: 'none', cameraOrbit: '10deg 75deg 105%', cameraTarget: '0m 1m 0m' }),
      kf(10, { type: 'none', cameraOrbit: '120deg 65deg 85%', cameraTarget: '0m 2m 0m' }),
    ] }],
  }));
  const model = page.locator('#artwork-model-3d');
  await expect(model).toHaveAttribute('camera-orbit', '10deg 75deg 105%');
  await run(page, 'seek', 9);
  await expect(model).toHaveAttribute('camera-orbit', '120deg 65deg 85%');
  await expect(model).toHaveAttribute('camera-target', '0m 2m 0m');
});

test('Wikipedia, Dropbox and GitHub page links become direct links', async ({ page }) => {
  for (const [link, direct] of [
    ['https://www.dropbox.com/s/abc/a.png?dl=0', 'https://www.dropbox.com/s/abc/a.png?raw=1'],
    ['https://www.dropbox.com/scl/a.png?rlkey=k&dl=0', 'https://www.dropbox.com/scl/a.png?rlkey=k&raw=1'],
    ['https://en.wikipedia.org/wiki/Main_Page#/media/File:A_-_b.jpg', 'https://en.wikipedia.org/wiki/Special:FilePath/A_-_b.jpg?width=3840'],
    ['https://it.m.wikipedia.org/wiki/File:C%C3%A8.png?uselang=it', 'https://it.wikipedia.org/wiki/Special:FilePath/C%C3%A8.png?width=3840'],
    ['https://commons.wikimedia.org/wiki/File:D.svg', 'https://commons.wikimedia.org/wiki/Special:FilePath/D.svg'],
    ['https://upload.wikimedia.org/wikipedia/commons/2/28/E.jpg', 'https://upload.wikimedia.org/wikipedia/commons/2/28/E.jpg'],
    ['https://github.com/u/r/blob/main/a.png', 'https://raw.githubusercontent.com/u/r/main/a.png'],
  ]) {
    await page.route(direct, (r) => r.fulfill({ path: 'carmignano.png' }));
    await page.goto('about:blank');
    await openPlayer(page, project({ mediaCues: [{ type: 'image', src: link, start: 0, end: 60 }] }));
    await expect(page.locator('#artwork-image-bg')).toHaveAttribute('src', direct);
  }
});

test('the last picture stays when its time is up, and no other painting appears', async ({ page }) => {
  await page.route('https://example.com/*.png', (r) => r.fulfill({ path: 'carmignano.png' }));
  const cue = (name: string, start: number, end: number) => ({ type: 'image', label: name, src: `https://example.com/${name}.png`, start, end });
  const img = page.locator('#artwork-image-bg');
  await openPlayer(page, project({ mediaCues: [cue('a', 2, 5), cue('b', 20, 25)] }));
  for (const [time, name] of [[0, 'a'], [4, 'a'], [12, 'a'], [22, 'b'], [60, 'b'], [3, 'a']] as const) {
    await run(page, 'seek', time);
    await expect(img).toHaveAttribute('src', `https://example.com/${name}.png`);
    await expect(img).toHaveAttribute('alt', name);
  }
  await page.goto('about:blank');
  await openPlayer(page, project());
  await page.waitForTimeout(200);
  await expect(img).toBeHidden();
});

test('the previous picture is not left on screen while the next one loads', async ({ page }) => {
  let deliver = () => {};
  const held = new Promise<void>((r) => { deliver = r; });
  await page.route('https://example.com/slow.png', async (r) => { await held; await r.fulfill({ path: 'carmignano.png' }); });
  await openPlayer(page, project({ mediaCues: [
    { type: 'image', src: 'carmignano.png', start: 0, end: 5 }, { type: 'image', src: 'https://example.com/slow.png', start: 5, end: 60 }] }));
  const img = page.locator('#artwork-image-bg');
  await expect(img).toBeVisible();
  await run(page, 'seek', 10);
  await expect(img).toBeHidden();
  deliver();
  await expect(img).toBeVisible();
});

// Two written clips: 'uno due tre quattro' at 1-5 s and 'cinque sei' at 5.5-8 s.
const clipProject = () => {
  const w = (word: string, start: number, end: number) => ({ word, start, end });
  return project({
    audioTracks: [{ src: 'silence:20' },
      { clip: 'c1', type: 'tts', ttsText: 'uno due tre quattro', start: 1, duration: 4 },
      { clip: 'c2', type: 'tts', ttsText: 'cinque sei', start: 5.5, duration: 2.5 }],
    timing: {
      words: [w('uno', 1, 2), w('due', 2, 3), w('tre', 3, 4), w('quattro', 4, 5), w('cinque', 5.5, 7), w('sei', 7, 8)],
      clips: [{ id: 'c1', start: 1, end: 5, count: 4 }, { id: 'c2', start: 5.5, end: 8, count: 2 }],
    },
  });
};
const highlighted = (page: Page) => page.locator('#subtitle-container .active');
const fire = (page: Page, event: string, charIndex = 0) => page.evaluate(([e, c]) => {
  const w = window as any, u = w.utterance;
  if (e === 'onend') w.utterance = null;
  u[e]({ charIndex: c });
}, [event, charIndex] as const);

test('subtitles follow the words of the voice', async ({ page }) => {
  await stubSpeech(page);
  await openPlayer(page, clipProject());
  await run(page, 'seek', 0.9);
  await run(page, 'play');
  await expect.poll(() => spoken(page)).toEqual(['uno due tre quattro']);
  await fire(page, 'onboundary', 8); // much faster than expected
  await expect(highlighted(page)).toHaveText('tre ');
  await fire(page, 'onend');
  await page.waitForTimeout(300);
  await expect(highlighted(page)).toHaveText('tre '); // no going back to earlier words
  await expect.poll(() => spoken(page), { timeout: 8000 }).toEqual(['uno due tre quattro', 'cinque sei']);
});

test('a slow voice finishes before the next clip starts', async ({ page }) => {
  await stubSpeech(page);
  await openPlayer(page, clipProject());
  await run(page, 'seek', 4.9);
  await run(page, 'play');
  await expect.poll(() => spoken(page)).toEqual(['quattro']);
  await fire(page, 'onboundary', 0);
  await expect.poll(() => page.evaluate(() => (window as any).player.currentTime)).toBeGreaterThan(6);
  expect(await spoken(page)).toEqual(['quattro']);
  await expect(highlighted(page)).toHaveText('quattro ');
  await fire(page, 'onend');
  await expect.poll(() => spoken(page)).toEqual(['quattro', 'cinque sei']); // and the next one is whole
});

test('moving into a clip speaks from the word that is due', async ({ page }) => {
  await stubSpeech(page);
  await openPlayer(page, clipProject());
  await run(page, 'seek', 2.6);
  await run(page, 'play');
  await expect.poll(() => spoken(page)).toEqual(['due tre quattro']);
  await run(page, 'seek', 1); // back to the start while it speaks
  await expect.poll(() => spoken(page)).toEqual(['due tre quattro', '(stop)', 'uno due tre quattro']);
  await run(page, 'seek', 5.5);
  await expect.poll(() => spoken(page)).toEqual(['due tre quattro', '(stop)', 'uno due tre quattro', '(stop)', 'cinque sei']);
});

test('the editor keeps captions with their language', async ({ page }) => {
  await page.goto('/editor.html');
  await page.setInputFiles('#import-file', { name: 'p.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project({
    timing: words('ciao', 'mondo'),
    languages: { it: { title: 'T' }, en: { title: 'EN', audioTracks: [{ src: 'demo.mp3?en' }] } },
  }))) });
  await page.click('.tab-btn[data-tab="info"]');
  await page.selectOption('#editor-lang-select', 'en');
  await expect(page.locator('#captions-status')).toContainText('No narration text');
  expect(await page.evaluate(() => (window as any).player.audio.src)).toContain('demo.mp3?en');
  await page.selectOption('#editor-lang-select', 'it');
  await expect(page.locator('#captions-status')).toContainText('1 clip, 2 words');
  expect(await page.evaluate(() => (window as any).player.audio.src)).toMatch(/demo\.mp3$/);
});

test('subtitles clear during a long silence', async ({ page }) => {
  await openPlayer(page, project({ timing: words('ciao', 'mondo') }));
  await run(page, 'seek', 1.5);
  await expect(page.locator('#subtitle-container')).toContainText('mondo');
  await run(page, 'seek', 20);
  await expect(page.locator('#subtitle-container')).toBeHidden();
});
