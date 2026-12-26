import { test, expect, Page } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] } });
const saved = async (page: Page) => { await page.waitForTimeout(450); return page.evaluate(() => JSON.parse(localStorage.getItem('emuse_audioguide_autosave')!)); };
const parts = (page: Page) => page.locator('.part');
const texts = (page: Page) => page.locator('.p-text').evaluateAll((all) => all.map((t) => (t as HTMLTextAreaElement).value));
const cursor = (page: Page, n: number, before: string, into = 0) => parts(page).nth(n).locator('textarea').evaluate((t: HTMLTextAreaElement, [word, by]) => {
  t.focus();
  const at = t.value.indexOf(word as string) + (by as number);
  t.setSelectionRange(at, at);
}, [before, into] as [string, number]);
const split = (page: Page, n: number) => parts(page).nth(n).locator('.p-split').click();

async function write(page: Page, text: string) {
  await page.goto('/editor.html');
  await page.setInputFiles('#picture-file', 'carmignano.png');
  await expect(page.locator('#artwork-image-bg')).toBeVisible();
  await page.fill('#simple-text', text);
  await page.click('#simple-add');
}
const point = async (page: Page, n: number, x: number) => {
  await parts(page).nth(n).locator('.p-point').click();
  const box = (await page.locator('#artwork-stage').boundingBox())!;
  await page.mouse.click(box.x + box.width * x, box.y + box.height / 2);
  await parts(page).nth(n).locator('.p-point').click();
};
const shownIn = async (page: Page) => {
  const { timing } = await saved(page), out = [];
  for (const c of timing.clips) {
    await page.evaluate((t) => (window as any).player.seek(t), (c.start + c.end) / 2 + 0.3);
    await page.waitForTimeout(150);
    out.push(await page.evaluate(() => (document.querySelector('#artwork-image-bg') as HTMLElement).style.transform));
  }
  return out;
};

test('a part is cut at the cursor, and each half can point at something else', async ({ page }) => {
  await write(page, 'The first part of the story.\n\nLook at the big vase in the middle. Then look at the lady on the left.\n\nThe last part of it.');
  await point(page, 1, 0.5);
  const before = (await saved(page)).timing.clips;

  // Without a place to cut it says what to do, and nothing changes.
  await cursor(page, 1, 'Look');
  await split(page, 1);
  await expect(parts(page).nth(1).locator('.p-note')).toContainText('Click in the text');
  await expect(parts(page)).toHaveCount(3);

  await cursor(page, 1, 'Then', 2); // in the middle of a word: the whole word goes with the second half
  await split(page, 1);
  await expect(parts(page)).toHaveCount(4);
  expect(await texts(page)).toEqual(['The first part of the story.', 'Look at the big vase in the middle.', 'Then look at the lady on the left.', 'The last part of it.']);
  await expect(parts(page).nth(1).locator('.p-note')).toBeHidden();

  const p = await saved(page), clips = p.timing.clips;
  expect(clips[0]).toEqual(before[0]);
  clips.slice(1).forEach((c: any, i: number) => expect(c.start).toBeGreaterThanOrEqual(clips[i].end));
  clips.forEach((c: any, i: number) => {
    const voice = p.audioTracks.filter((t: any) => t.clip === c.id);
    expect(voice).toHaveLength(1);
    expect(voice[0]).toMatchObject({ type: 'tts', start: c.start });
    expect(voice[0].duration).toBeCloseTo(c.end - c.start, 1);
  });
  expect(p.audioTracks.filter((t: any) => t.clip).map((t: any) => t.ttsText).sort()).toEqual((await texts(page)).sort());

  let shown = await shownIn(page);
  expect(shown[1]).toBe(shown[2]);
  expect(shown[0]).not.toBe(shown[1]);
  expect(shown[3]).toBe(shown[0]);
  const first = shown[1];
  await point(page, 2, 0.25);
  shown = await shownIn(page);
  expect(shown[1]).toBe(first);
  expect(shown[2]).not.toBe(first);
  expect(shown[3]).toBe(shown[0]);
});

test('words typed just before cutting are kept, and the cut can be undone', async ({ page }) => {
  await write(page, 'One two three four.');
  await parts(page).nth(0).locator('textarea').fill('One two three four. Five six seven eight.');
  await cursor(page, 0, 'Five');
  await split(page, 0);
  await expect(parts(page)).toHaveCount(2);
  expect(await texts(page)).toEqual(['One two three four.', 'Five six seven eight.']);
  await parts(page).nth(1).locator('textarea').focus();
  await parts(page).nth(0).locator('textarea').focus();
  expect(await texts(page)).toEqual(['One two three four.', 'Five six seven eight.']);
  await page.waitForTimeout(500);
  await page.click('#undo-action');
  await expect(parts(page)).toHaveCount(1);
});

test('moving or deleting a part, or choosing a voice for all, is one step to undo', async ({ page }) => {
  await write(page, 'The first one.\n\nThe second one is quite a bit longer than that.\n\nThe third one.');
  await point(page, 1, 0.5);
  for (const act of [
    () => parts(page).nth(1).locator('.p-down').click(),
    () => parts(page).nth(1).locator('.p-del').click(),
    () => page.selectOption('#simple-voice', 'none'),
  ]) {
    const before = await saved(page);
    await act();
    const after = await saved(page);
    expect([after.timing, after.audioTracks]).not.toEqual([before.timing, before.audioTracks]);
    await page.click('#undo-action');
    const undone = await saved(page);
    const aims = (p: any) => p.annotations.flatMap((l: any) => l.keyframes.map((k: any) => [k.time, k.x, k.y, k.zoom, k.type]));
    expect([undone.timing, undone.audioTracks, aims(undone)]).toEqual([before.timing, before.audioTracks, aims(before)]);
  }
});

test('a recording is cut where it is quiet, not in the middle of a word', async ({ page }) => {
  await write(page, 'one two three four five six seven eight.');
  const p = await saved(page), clip = p.timing.clips[0];
  // Ten seconds of sound with a pause between 5.8 and 6.2; from the length of the words the cut would be at about 5.
  const rate = 8000, sound = Buffer.alloc(44 + rate * 10 * 2);
  sound.write('RIFF', 0); sound.writeUInt32LE(36 + rate * 20, 4); sound.write('WAVEfmt ', 8); sound.writeUInt32LE(16, 16); sound.writeUInt16LE(1, 20); sound.writeUInt16LE(1, 22);
  sound.writeUInt32LE(rate, 24); sound.writeUInt32LE(rate * 2, 28); sound.writeUInt16LE(2, 32); sound.writeUInt16LE(16, 34); sound.write('data', 36); sound.writeUInt32LE(rate * 20, 40);
  for (let i = 0; i < rate * 10; i++) sound.writeInt16LE(i / rate > 5.8 && i / rate < 6.2 ? 0 : Math.round(9000 * Math.sin(i * 0.4)), 44 + i * 2);
  await page.route('**/voice.wav', (r) => r.fulfill({ contentType: 'audio/wav', body: sound }));
  p.audioTracks = [{ ...p.audioTracks[0], src: 'silence:12' }, { id: 'v', clip: clip.id, name: 'Narration', src: 'voice.wav', start: 0, trimStart: 0, duration: 10, volume: 1 }];
  p.timing.words.forEach((w: any, i: number) => { w.start = i * 1.25; w.end = i * 1.25 + 1.25; });
  Object.assign(clip, { start: 0, end: 10 });
  page.on('dialog', (d) => d.accept());
  await page.setInputFiles('#import-file', { name: 'p.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(p)) });
  await expect(parts(page).nth(0).locator('.p-name')).toContainText('your recording');
  await cursor(page, 0, 'five');
  await split(page, 0);
  await expect(parts(page)).toHaveCount(2);
  const q = await saved(page), [a, b] = q.timing.clips.map((c: any) => q.audioTracks.find((t: any) => t.clip === c.id));
  expect(b.trimStart).toBeGreaterThan(5.8);
  expect(b.trimStart).toBeLessThan(6.2);
  expect(b.start).toBeCloseTo(a.start + a.duration, 2);
  expect(b.start + b.duration).toBeCloseTo(10, 1);
  expect(q.timing.clips[1].start).toBeCloseTo(b.start, 1);
});

test('both halves of a natural voice are read again', async ({ page }) => {
  const asked: string[] = [];
  const wav = Buffer.alloc(44 + 16000, 128);
  wav.write('RIFF', 0); wav.writeUInt32LE(16036, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(8000, 28); wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write('data', 36); wav.writeUInt32LE(16000, 40);
  await page.route('**/api/studio', (r) => r.fulfill({ json: { translator: null, voices: [{ id: 'en-woman', label: 'woman', lang: 'en' }] } }));
  await page.route('**/api/speak', (r) => { asked.push(r.request().postDataJSON().text); return r.fulfill({ contentType: 'audio/wav', body: wav }); });
  await write(page, 'one two three. four five six.');
  await expect(page.locator('#voice-try')).toBeEnabled();
  await expect.poll(() => asked).toEqual(['one two three. four five six.']);

  await page.click('#voice-try'); // hears the first sentence, changes nothing
  await expect.poll(() => asked.at(-1)).toBe('one two three.');
  await expect(page.locator('#voice-try')).toHaveText('Stop');
  await page.click('#voice-try');
  await expect(page.locator('#voice-try')).toHaveText('Try it');

  await cursor(page, 0, 'four');
  await split(page, 0);
  await expect.poll(() => asked.slice(2)).toEqual(['one two three.', 'four five six.']);
  await expect(page.locator('#voice-try')).toBeEnabled();
  const p = await saved(page), voices = p.audioTracks.filter((t: any) => t.clip);
  expect(voices.map((t: any) => [t.spoken, t.trimStart, t.duration])).toEqual([['one two three.', 0, 2], ['four five six.', 0, 2]]);
  expect(new Set(voices.map((t: any) => t.src)).size).toBe(2);
});

test('the list of voices is short, the rest is one choice away, and a voice can be tried', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as any, voice = ([name, lang]: string[]) => ({ name, lang, voiceURI: name, default: false, localService: true });
    w.said = [];
    w.SpeechSynthesisUtterance = function (this: any, text: string) { this.text = text; };
    speechSynthesis.getVoices = () => [['Albert', 'en-US'], ['Bad News', 'en-US'], ['Zarvox', 'en-US'], ['Fred', 'en-US'], ['Grandma (English (UK))', 'en-GB'], ['Daniel', 'en-GB'], ['Karen', 'en-AU'],
      ['Moira', 'en_IE'], ['Rishi', 'en-IN'], ['Samantha', 'en-US'], ['Tessa', 'en-ZA'], ['Serena', 'en-GB'], ['Alice', 'it-IT'], ['Federica', 'it-IT']].map(voice) as any;
    speechSynthesis.speak = (u: any) => { w.said.push([u.voice && u.voice.name, u.text]); w.last = u; setTimeout(() => u.onstart && u.onstart({}), 0); };
    speechSynthesis.cancel = () => { const u = w.last; w.last = null; if (u) setTimeout(() => u.onend && u.onend({}), 0); };
  });
  await write(page, 'Look at the big vase. It is made of stone.');
  const menu = page.locator('#simple-voice'), names = () => menu.locator('option').allTextContents();
  const short = await names();
  expect(short[0]).toBe('Voice of the visitor’s device');
  expect(short.slice(1, 6).sort()).toEqual(['Daniel (United Kingdom)', 'Karen (Australia)', 'Moira (Ireland)', 'Rishi (India)', 'Samantha (United States)']);
  expect(short.slice(6)).toEqual(['Nobody yet (subtitles only)', 'More voices (7)…']);

  await menu.selectOption('device:Karen');
  const project = await saved(page), said = () => page.evaluate(() => (window as any).said);
  expect(project.audioTracks.at(-1).voiceURI).toBe('Karen');
  await page.click('#voice-try');
  expect((await said()).at(-1)).toEqual(['Karen', 'Look at the big vase.']);
  await expect(page.locator('#voice-try')).toHaveText('Stop');
  await page.evaluate(() => (window as any).last.onboundary({ charIndex: 0 }));
  await page.evaluate(() => (window as any).last.onend({}));
  await expect(page.locator('#voice-try')).toHaveText('Try it');
  // Stopping it does not make it look like a voice that says nothing, and listening takes over.
  await page.click('#voice-try');
  await page.click('#voice-try');
  await page.waitForTimeout(100);
  expect(await said()).toHaveLength(2);
  await page.click('#voice-try');
  await page.click('#simple-listen');
  await expect(page.locator('#voice-try')).toHaveText('Try it');
  await expect.poll(async () => (await said()).at(-1)).toEqual(['Karen', 'Look at the big vase. It is made of stone.']);
  expect(await page.evaluate(() => !!(window as any).last)).toBe(true); // still speaking
  await page.click('#simple-listen');
  expect((await saved(page)).audioTracks).toEqual(project.audioTracks);

  await menu.selectOption('more');
  await expect(menu).toHaveValue('device:Karen');
  const all = await names();
  expect(all).toHaveLength(14);
  expect(all).toContain('Zarvox (United States)');
  await page.selectOption('#simple-lang', 'it');
  expect((await names()).slice(2, 4)).toEqual(['Alice (Italy)', 'Federica (Italy)']);
});
