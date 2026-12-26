import { test, expect, Page } from '@playwright/test';
import { mapTime, sentencesOf, timesIn } from '../player.js';

const span = (key: string, start: number, end: number) => ({ key, start, end });
const A = [span('a', 1, 3), span('b', 5, 7), span('c', 8, 10)];

test.describe('finding a time in another language', () => {
  test('sentences keep their beginning, middle and end', () => {
    const B = [span('a', 1, 5), span('b', 6, 7), span('c', 9, 15)];
    expect([1, 2, 3, 4, 5, 6, 7, 7.5, 8, 9, 10, 12].map((t) => mapTime(t, A, B))).toEqual([1, 3, 5, 5.5, 6, 6.5, 7, 8, 9, 12, 15, 17]);
  });
  test('the opening stays at 0, and nothing in common changes nothing', () => {
    expect(mapTime(0, A, [span('a', 6, 8)])).toBe(0);
    expect(mapTime(4, A, [])).toBe(4);
    expect(mapTime(4, A, [span('x', 0, 1)])).toBe(4);
  });
  test('sentences in another order take their effects along', () => {
    const swapped = [span('b', 1, 3), span('a', 5, 7), span('c', 8, 10)];
    expect([2, 6, 9].map((t) => mapTime(t, A, swapped))).toEqual([6, 2, 9]);
    expect(mapTime(3.2, A, swapped)).toBe(7.2); // just after a
    expect(mapTime(4.9, A, swapped)).toBe(0.9); // just before b
  });
  test('translations of translations and clips cut in two still match', () => {
    const timing = (...clips: any[]) => ({ clips });
    const languages = {
      en: { timing: timing({ id: 'e', start: 0, end: 4 }) },
      it: { from: 'en', source: [{ kind: 'clip', of: 'e', id: 'i' }], timing: timing({ id: 'i', start: 0, end: 3 }, { id: 'i2', part: 'i', start: 3, end: 8 }) },
      fr: { from: 'it', source: [{ kind: 'clip', of: 'i', id: 'f' }], timing: timing({ id: 'f', start: 2, end: 4 }) },
    };
    expect(sentencesOf(languages, 'it')).toEqual([span('e', 0, 8)]);
    expect(timesIn({ time: 2 }, 'it', 'en', languages)).toEqual({ time: 4 });
    expect(timesIn({ time: 4, home: { lang: 'en', time: 2 } }, 'fr', 'it', languages)).toEqual({ time: 3 });
  });
});

const words = (text: string, start: number, end: number) => text.split(' ').map((word, i, all) => ({ word, start: start + (i * (end - start)) / all.length, end: start + ((i + 1) * (end - start)) / all.length }));
const version = (p: string, times: number[][]) => ({
  audioTracks: [{ id: 'm', name: 'Main', src: 'silence:40', start: 0, volume: 1 }, { id: `music-${p}`, name: 'Music', src: 'park-ambience.mp3', start: times[1][0], duration: 2 }],
  textCues: [],
  timing: { words: times.flatMap(([s, e], i) => words(`${p} number ${i}`, s, e)), clips: times.map(([start, end], i) => ({ id: `${p}${i}`, start, end, count: 3 })) },
});
const en = version('en', [[0, 4], [6, 10], [12, 16]]), it = version('it', [[0, 8], [9, 11], [20, 26]]);
const kf = (time: number) => ({ time, x: 50, y: 50, zoom: 2, type: 'circle', effect: 'none', points: [] });
const project = {
  version: 1, metadata: { title: 'Guide', artist: '', language: 'en', description: '' }, ...en,
  mediaCues: [{ id: 'p', type: 'image', label: 'One', src: 'carmignano.png', start: 0, end: 6 }, { id: 'q', type: 'image', label: 'Two', src: 'carmignano.png', start: 6, end: 16 }],
  annotations: [{ name: 'L', keyframes: [kf(0), kf(2), kf(4), kf(6), kf(16)] }],
  languages: { en: { label: 'English', title: 'Guide', ...en }, it: { label: 'Italiano', title: 'Guida', from: 'en', source: [0, 1, 2].map((i) => ({ kind: 'clip', of: `en${i}`, id: `it${i}`, text: `en number ${i}` })), ...it } },
};
const open = async (page: Page) => {
  await page.goto('/editor.html');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('emuse_audioguide_autosave'))).not.toBeNull();
  await page.setInputFiles('#import-file', { name: 'p.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) });
  await expect(page.locator('#meta-title')).toHaveValue('Guide');
};
const saved = async (page: Page) => { await page.waitForTimeout(450); return page.evaluate(() => JSON.parse(localStorage.getItem('emuse_audioguide_autosave')!)); };
const times = (p: any) => p.annotations[0].keyframes.map((k: any) => k.time);
const pictures = (p: any) => p.mediaCues.map((c: any) => [c.start, c.end]);
const setStart = async (page: Page, clip: number, start: string) => {
  await page.click('.tab-btn[data-tab="script"]');
  const box = page.locator('#script-list .cue-card').nth(clip).locator('.sc-start');
  await box.fill(start);
  await box.blur();
};

test('the editor shows each language at its own pace, and going back changes nothing', async ({ page }) => {
  await open(page);
  await expect(page.locator('.kf-sentence').nth(1)).toHaveText('With clip 1: “en number 0”');
  for (let i = 0; i < 3; i++) {
    await page.click('#lang-chip-it');
    const p = await saved(page);
    expect(times(p)).toEqual([0, 4, 8, 9, 26]);
    expect(pictures(p)).toEqual([[0, 9], [9, 26]]);
    await page.click('#lang-chip-en');
    const q = await saved(page);
    expect(times(q)).toEqual([0, 2, 4, 6, 16]);
    expect(pictures(q)).toEqual([[0, 6], [6, 16]]);
    expect(JSON.stringify(q.annotations)).not.toContain('home');
  }
});

test('moving a sentence takes along what belongs to it, in that language only', async ({ page }) => {
  await open(page);
  await setStart(page, 1, '7'); // 6-10 becomes 7-11
  let p = await saved(page);
  expect(times(p)).toEqual([0, 2, 4, 7, 16]);
  expect(pictures(p)).toEqual([[0, 7], [7, 16]]);
  expect(p.audioTracks[1].start).toBe(7);
  await page.click('#lang-chip-it');
  p = await saved(page);
  expect(times(p)).toEqual([0, 4, 8, 9, 26]);
  await setStart(page, 1, '12');
  expect(times(await saved(page))).toEqual([0, 4, 8, 12, 26]);
  await page.click('#lang-chip-en');
  expect(times(await saved(page))).toEqual([0, 2, 4, 7, 16]);
});

test('an effect set in one language lands on the same sentence in the other', async ({ page }) => {
  await open(page);
  await page.click('#lang-chip-it');
  await page.click('.tab-btn[data-tab="annotate"]');
  const box = page.locator('.keyframe-item input').nth(4); // time of the second keyframe
  await box.fill('6');
  await box.blur();
  expect(times(await saved(page))).toEqual([0, 6, 8, 9, 26]);
  await page.click('#lang-chip-en');
  expect(times(await saved(page))).toEqual([0, 3, 4, 6, 16]);
  await page.click('#lang-chip-it');
  expect(times(await saved(page))).toEqual([0, 6, 8, 9, 26]);
  // Without Italian, everything keeps its English time.
  page.on('dialog', (d) => d.accept());
  await page.click('#lang-remove');
  const p = await saved(page);
  expect(times(p)).toEqual([0, 3, 4, 6, 16]);
  expect(JSON.stringify(p)).not.toContain('home');
});
