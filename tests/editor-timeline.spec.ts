import { test, expect, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const kf = (time: number, extra = {}) => ({ time, x: 50, y: 50, zoom: 1, type: 'circle', effect: 'none', points: [], ...extra });
const project = {
  version: 1,
  metadata: { title: 'Prova', artist: 'A', language: 'it' },
  audioTracks: [
    { id: 'a', name: 'main', src: 'demo.mp3', start: 0, volume: 0.4 },
    { id: 'b', name: 'second', src: 'demo.mp3?second', start: 30, duration: 10, volume: 0.7 },
    { id: 'c', name: 'speech', type: 'tts', ttsText: 'ciao', src: '', start: 50, duration: 5 },
  ],
  mediaCues: [{ id: 'm', type: 'image', label: 'Art', src: 'carmignano.png', start: 0, end: 20 }],
  textCues: [{ id: 't', text: 'ciao', start: 5, end: 10, position: 'top', color: '#ffffff' }],
  annotations: [{ name: 'L', keyframes: [kf(0), kf(12)] }],
};

async function openEditor(page: Page, data: unknown = project) {
  await page.goto('/editor.html');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('emuse_audioguide_autosave'))).not.toBeNull();
  await page.setInputFiles('#import-file', { name: 'p.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
  await expect(page.locator('#meta-title')).toHaveValue('Prova');
  await expect.poll(() => page.evaluate(() => (window as any).player.audio.readyState)).toBeGreaterThan(0); // the timeline is redrawn when the length is known
}
const saved = async (page: Page) => {
  await page.waitForTimeout(500);
  return page.evaluate(() => JSON.parse(localStorage.getItem('emuse_audioguide_autosave')!));
};
const mainAudio = (page: Page) => page.evaluate(() => {
  const a = (window as any).player.audio;
  return [a.src.split('/').pop(), a.volume];
});

async function dragBy(page: Page, selector: string, seconds: number, shift = false, steps = 10) {
  const target = page.locator(selector);
  await target.scrollIntoViewIfNeeded();
  const b = (await target.boundingBox())!;
  const x = b.x + Math.min(8, b.width / 2), y = b.y + b.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  if (shift) await page.keyboard.down('Shift');
  await page.mouse.move(x + seconds * 14, y, { steps }); // 14 px per second by default
  await page.mouse.up();
  if (shift) await page.keyboard.up('Shift');
}
async function moveAudioTrack(page: Page, from: number, to: number) {
  const rows = page.locator('.tl-label[data-kind="audio"]');
  await rows.nth(Math.max(from, to)).scrollIntoViewIfNeeded();
  const a = (await rows.nth(from).boundingBox())!, b = (await rows.nth(to).boundingBox())!;
  await page.mouse.move(a.x + 30, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + 30, b.y + b.height / 2, { steps: 5 });
  await page.mouse.up();
}

test('the first audio track is what the main player plays, at its volume', async ({ page }) => {
  await openEditor(page);
  expect(await mainAudio(page)).toEqual(['demo.mp3', 0.4]);
  await moveAudioTrack(page, 1, 0);
  await expect.poll(() => mainAudio(page)).toEqual(['demo.mp3?second', 0.7]);
  expect((await saved(page)).audioTracks.map((t: any) => t.name)).toEqual(['second', 'main', 'speech']);
});

test('speech cannot become the main narration', async ({ page }) => {
  await openEditor(page);
  const dialog = page.waitForEvent('dialog').then((d) => d.accept());
  await moveAudioTrack(page, 2, 0);
  await dialog;
  expect((await saved(page)).audioTracks.map((t: any) => t.name)).toEqual(['main', 'second', 'speech']);
});

test('the player uses the main track volume', async ({ page }) => {
  await page.goto('/player.html#project=' + Buffer.from(JSON.stringify(project)).toString('base64url'));
  await expect.poll(() => mainAudio(page)).toEqual(['demo.mp3', 0.4]);
});

test('text and audio clips snap to nearby edges, unless Shift is held', async ({ page }) => {
  await openEditor(page);
  await dragBy(page, '.tl-clip.type-text', 7.2); // 12.2 -> keyframe at 12
  expect((await saved(page)).textCues[0].start).toBe(12);
  await dragBy(page, '.tl-clip.type-text', 0.5, true);
  expect((await saved(page)).textCues[0].start).toBe(12.5);
  await dragBy(page, '.tl-clip.type-audio >> text=second', -9.8); // 20.2 -> media end at 20
  expect((await saved(page)).audioTracks[1].start).toBe(20);
});

test('a clip does not stick to its own position', async ({ page }) => {
  await openEditor(page, { ...project, textCues: [], annotations: [], mediaCues: [{ ...project.mediaCues[0], start: 10, end: 20 }] });
  await dragBy(page, '.tl-clip.type-image', 5.3, false, 75); // slowly: a pixel at a time
  expect((await saved(page)).mediaCues[0].start).toBe(15.3);
});

test('zoom and effects are previewed on video too', async ({ page }) => {
  const zoomed = { zoom: 2, effect: 'blur' };
  await openEditor(page, {
    ...project,
    mediaCues: [{ id: 'v', type: 'video', src: 'missing.mp4', start: 0, end: 20 }],
    annotations: [{ name: 'L', keyframes: [kf(0, zoomed), kf(12, zoomed)] }],
  });
  await expect.poll(() => page.evaluate(() => {
    const style = (id: string) => document.getElementById(id)!.style;
    return [style('artwork-video-bg').transform.includes('scale(2)'), style('artwork-video-bg').filter.includes('blur'),
      style('artwork-video-fg').clipPath.includes('fg-clip')];
  })).toEqual([true, true, true]);
});

test('tabs work from the keyboard', async ({ page }) => {
  await openEditor(page);
  await page.locator('#tabbtn-annotate').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#tabbtn-info')).toBeFocused();
  await expect(page.locator('#tab-info')).toBeVisible();
  await expect(page.locator('#tabbtn-info')).toHaveAttribute('aria-selected', 'true');
});

for (const tab of ['annotate', 'info', 'media', 'audio', 'text']) {
  test(`the ${tab} tab has no accessibility violations`, async ({ page }) => {
    await openEditor(page);
    await page.click(`.tab-btn[data-tab="${tab}"]`);
    await page.locator('#control-pane').evaluate((pane) => { pane.scrollTop = pane.scrollHeight; }); // the bar at the bottom covers what can be scrolled clear of it
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
    expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target.join(' '))])).toEqual([]);
  });
}

test('track labels line up with their tracks when the timeline overflows', async ({ page }) => {
  await page.goto('/editor.html');
  await page.click('.tab-btn[data-tab="text"]');
  for (let i = 0; i < 8; i++) await page.click('#add-text-cue');
  const offsets = await page.evaluate(() => {
    const tops = (sel: string) => [...document.querySelectorAll(sel)].map((e) => e.getBoundingClientRect().top);
    const lanes = tops('.tl-lane');
    return tops('#tl-labels-rows .tl-label').map((y, i) => Math.round(Math.abs(y - lanes[i])));
  });
  expect(offsets.length).toBeGreaterThan(8);
  expect(Math.max(...offsets)).toBeLessThanOrEqual(1);
});
