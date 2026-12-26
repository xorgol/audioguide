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
  await page.goto('/player.html#project=' + Buffer.from(JSON.stringify(data)).toString('base64url'));
  await expect(page.locator('#artwork-title')).toHaveText('T');
  await expect(page.locator('#transcript-content')).not.toHaveText('…');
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
  await page.click('#lang-chip-en');
  await expect(page.locator('#captions-status')).toContainText('No narration text');
  expect(await page.evaluate(() => (window as any).player.audio.src)).toContain('demo.mp3?en');
  await page.click('#lang-chip-it');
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

test('the device voice speaks the language of the text, not that of the device', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as any, voice = (name: string, lang: string, extra = {}) => ({ name, lang, voiceURI: name, default: false, ...extra });
    w.said = [];
    w.SpeechSynthesisUtterance = function (this: any, text: string) { this.text = text; };
    speechSynthesis.getVoices = () => [voice('Samantha', 'en-US', { default: true }), voice('Eddy (Italian)', 'it-IT'), voice('Alice', 'it-IT'), voice('Amélie', 'fr_CA'), voice('Thomas', 'fr-FR')] as any;
    speechSynthesis.speak = (u: any) => { w.said.push(u.voice ? u.voice.name : u.lang); };
    speechSynthesis.cancel = () => {};
  });
  const tts = (lang: string, text: string, more = {}) => [{ id: 'a', src: 'silence:60' }, { id: lang, type: 'tts', ttsText: text, lang, start: 0, duration: 60, ...more }];
  await openPlayer(page, project({ audioTracks: tts('it-IT', 'ciao'), languages: {
    it: { label: 'it', audioTracks: tts('it-IT', 'ciao') }, fr: { label: 'fr', audioTracks: tts('fr', 'salut', { voiceURI: 'not on this device' }) },
    en: { label: 'en', audioTracks: tts('en-GB', 'hello') }, de: { label: 'de', audioTracks: tts('de-DE', 'hallo') } } }));
  await run(page, 'play');
  const said = () => page.evaluate(() => (window as any).said.at(-1));
  await expect.poll(said).toBe('Alice');
  for (const [lang, name] of [['fr', 'Thomas'], ['en', 'Samantha'], ['de', 'de-DE']]) {
    await page.selectOption('#lang-select', lang);
    await expect.poll(said).toMatch(new RegExp(lang === 'fr' ? 'Thomas|Amélie' : name));
  }
});

// Two seconds of a test picture.
const clip = Buffer.from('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', 'base64');

test('a video is loaded before its turn, and starts again when it is shorter than its place', async ({ page }) => {
  let asked = 0;
  await page.route('**/clip.webm', (r) => { asked++; return r.fulfill({ contentType: 'video/webm', body: clip }); });
  await page.addInitScript(() => {
    const w = window as any;
    w.jumps = 0;
    document.addEventListener('seeking', (e) => { if ((e.target as Element).id === 'artwork-video-bg') w.jumps++; }, true);
  });
  const src = 'data:video/webm;base64,' + clip.toString('base64'); // can be searched, unlike a faked file
  await openPlayer(page, project({ mediaCues: [{ type: 'image', src: 'carmignano.png', start: 0, end: 20 }, { type: 'video', src: '/clip.webm', start: 50, end: 60 }] }));
  await expect.poll(() => asked).toBeGreaterThan(0); // still showing the picture
  await expect(page.locator('#artwork-video-bg')).toBeHidden();

  await openPlayer(page, project({ mediaCues: [{ type: 'image', src: 'carmignano.png', start: 0, end: 1 }, { type: 'video', src, start: 1, end: 8 }] }));
  await page.reload();
  await page.click('.em-play');
  await expect(page.locator('#artwork-video-bg')).toBeVisible();
  await page.evaluate(() => (window as any).player.seek(2.5));
  const at = () => page.evaluate(() => { const v = document.getElementById('artwork-video-bg') as HTMLVideoElement; return [v.currentTime, v.paused, (window as any).player.currentTime]; });
  await page.waitForTimeout(2500); // past the end of the clip
  const [time, paused, now] = (await at()) as [number, boolean, number];
  const apart = Math.abs(time - ((now - 1) % 2));
  expect(Math.min(apart, 2 - apart)).toBeLessThan(0.5);
  expect(paused).toBe(false);
  expect(await page.evaluate(() => (window as any).jumps)).toBeLessThan(8); // it was moved thirty times a second
});

test('a device voice that says nothing is replaced by the next one', async ({ page }) => {
  await page.goto('/player.html');
  const said = await page.evaluate(async () => {
    const { speakText } = await import('/player.js' as any);
    const voice = (name: string, localService = true) => ({ name, lang: 'fr-FR', voiceURI: name, default: false, localService });
    const said: string[] = [];
    speechSynthesis.getVoices = () => [voice('Google français', false), voice('Daniel (French (France))'), voice('Marie'), voice('Thomas')] as any;
    speechSynthesis.cancel = () => {};
    Object.defineProperty(SpeechSynthesisUtterance.prototype, 'voice', { writable: true, value: null });
    speechSynthesis.speak = (u: any) => {
      said.push(u.voice.name);
      if (u.voice.name.startsWith('Google')) return; // offline: never starts
      setTimeout(() => {
        u.onstart();
        if (u.voice.name === 'Marie') return u.onend(); // listed, but ends at once
        u.onboundary({ charIndex: 0 });
        u.onend();
      }, 10);
    };
    const speak = () => new Promise((done) => speakText("C'est votre appareil qui lit.", { lang: 'fr-FR', onend: done }));
    await speak();
    await speak(); // the silent ones are not tried again
    return said;
  });
  expect(said).toEqual(['Google français', 'Marie', 'Thomas', 'Thomas']);
});

test('the controls speak the language of the guide', async ({ page }) => {
  await page.goto('/player.html');
  const name = (sel: string) => page.locator(sel).getAttribute('aria-label');
  await expect(page.locator('#toggle-display')).toHaveText('Mostra trascrizione');
  await page.selectOption('#lang-select', 'fr');
  await expect(page.locator('#toggle-display')).toHaveText('Voir la transcription');
  await page.click('#toggle-display');
  await expect(page.locator('#toggle-display')).toHaveText('Voir les sous-titres');
  await expect(page.locator('#toggle-info')).toHaveText('Infos');
  expect([await name('.em-play'), await name('#lang-select')]).toEqual(['Lecture ou pause', 'Langue']);
  await page.selectOption('#lang-select', 'en');
  await expect(page.locator('#toggle-display')).toHaveText('Switch to Subtitles');
  expect(await name('.em-play')).toBe('Play or pause');
  // Every language the editor offers has its own words; regions and unknown codes find some too.
  const missing = await page.evaluate(async () => {
    const { labelsFor } = await import('/player.js' as any);
    const editor = await (await fetch('/editor.html')).text();
    const codes = [...editor.match(/LANGUAGE_NAMES = \{([^}]*)\}/)![1].matchAll(/(\w\w): '/g)].map((m) => m[1]);
    const same = codes.filter((c) => c !== 'en' && labelsFor(c).play === labelsFor('en').play);
    return { count: codes.length, same, region: labelsFor('pt-BR').language, unknown: labelsFor('xx').language };
  });
  expect(missing).toEqual({ count: 21, same: [], region: 'Idioma', unknown: 'Language' });
});

test('the buttons fit a small phone in every language', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 700 });
  await page.goto('/player.html');
  await expect(page.locator('#toggle-info')).toBeVisible();
  expect(await page.evaluate(async () => {
    const { labelsFor } = await import('/player.js' as any), wide: string[] = [];
    for (const lang of 'en it fr de es pt ru zh ja ko nl pl uk ro cs el sv da fi hu tr'.split(' ')) {
      const t = labelsFor(lang);
      document.querySelector('#toggle-info')!.textContent = t.info;
      for (const text of [t.toTranscript, t.toSubtitles]) {
        document.querySelector('#toggle-display')!.textContent = text;
        if (document.documentElement.scrollWidth > innerWidth) wide.push(`${lang}: ${text}`);
      }
    }
    return wide;
  })).toEqual([]);
});
