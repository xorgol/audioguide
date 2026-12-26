import { test, expect, Page } from '@playwright/test';

const keyframe = (time: number, extra = {}) => ({
  time, x: 30, y: 60, zoom: 2, radius: 5, type: 'circle', effect: 'none', color: '#ffd700', thickness: 2, points: [], ...extra,
});
const project = (extra = {}) => ({
  version: 1,
  metadata: { title: 'T', artist: 'A', language: 'it' },
  audioTracks: [{ id: 'a', name: 'a', src: 'demo.mp3', start: 0, duration: 0, volume: 1 }],
  mediaCues: [{ id: 'm', type: 'image', label: 'Art', src: 'carmignano.png', start: 0, end: 60 }], textCues: [],
  annotations: [{ name: 'L', keyframes: [keyframe(0, extra), keyframe(20, extra)] }],
});

// Marker centre as a percentage of the unzoomed artwork area.
const markerPosition = (page: Page) => page.evaluate(() => {
  const m = document.querySelector('#annotation-layer > ellipse')!.getBoundingClientRect();
  const s = document.getElementById('artwork-stage')!.getBoundingClientRect();
  return [((m.x + m.width / 2 - s.x) / s.width) * 100, ((m.y + m.height / 2 - s.y) / s.height) * 100];
});
async function expectCentred(page: Page) {
  await expect(page.locator('#annotation-layer > ellipse').first()).toBeAttached();
  // The view settles once the picture has loaded.
  await expect.poll(async () => Math.max(...(await markerPosition(page)).map((v) => Math.abs(v - 50)))).toBeLessThan(1);
}

async function openEditor(page: Page, data: any = { ...project(), annotations: [] }) {
  await page.goto('/editor.html');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('emuse_audioguide_autosave'))).not.toBeNull();
  await page.setInputFiles('#import-file', { name: 'p.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
  await expect.poll(() => page.locator('#artwork-image-bg').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  await expect(page.locator('.keyframe-item')).toHaveCount(data.annotations.length ? 2 : 0);
}
const keyframes = async (page: Page) => {
  await page.waitForTimeout(500); // autosave runs shortly after an edit
  return page.evaluate(() => JSON.parse(localStorage.getItem('emuse_audioguide_autosave')!).annotations[0]?.keyframes);
};
const stageBox = async (page: Page) => (await page.locator('#artwork-stage').boundingBox())!;

test('player centres the zoom on the focus point', async ({ page }) => {
  await page.goto('/player.html#project=' + Buffer.from(JSON.stringify(project({ zoom: 6 }))).toString('base64url'));
  await expect.poll(() => page.locator('#artwork-image-bg').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  await expectCentred(page);
});

test('editor centres the zoom on the focus point', async ({ page }) => {
  await openEditor(page, project({ zoom: 4 }));
  await expectCentred(page);
});

for (const zoom of [1, 2]) {
  test(`a dragged pointer marker follows the mouse at zoom ${zoom}`, async ({ page }) => {
    await openEditor(page, project({ type: 'pointer', x: 50, y: 50, zoom }));
    const b = await stageBox(page);
    await page.mouse.move(b.x + b.width * 0.5, b.y + b.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * 0.7, b.y + b.height * 0.6, { steps: 10 });
    await page.mouse.up();
    const [kf] = await keyframes(page);
    expect(Math.abs(kf.x - (50 + 20 / zoom))).toBeLessThan(0.5);
    expect(Math.abs(kf.y - (50 + 10 / zoom))).toBeLessThan(0.5);
  });
}

// How far the artwork's edges are inside the view: more than 0 is a gap.
const gaps = (page: Page, view: string) => page.evaluate((v) => {
  const a = document.getElementById('artwork-image-bg')!.getBoundingClientRect(), b = document.querySelector(v)!.getBoundingClientRect();
  return [a.left - b.left, b.right - a.right, a.top - b.top, b.bottom - a.bottom].map(Math.round);
}, view);
for (const [where, view] of [['player', '#image-container'], ['editor', '#viewport-container']]) {
  test(`zooming on a corner stays inside the picture in the ${where}`, async ({ page }) => {
    const corner = project({ x: 95, y: 4, zoom: 3 }), plain = project({ x: 95, y: 4, zoom: 1 });
    const open = async (p: unknown) => {
      if (where === 'editor') return openEditor(page, p);
      await page.goto('about:blank');
      await page.goto('/player.html#project=' + Buffer.from(JSON.stringify(p)).toString('base64url'));
    };
    await open(corner);
    await expect(page.locator('#artwork-image-bg')).toHaveAttribute('style', /scale\(3\)/);
    await expect.poll(async () => Math.max(...(await gaps(page, view)))).toBeLessThanOrEqual(1);
    await open(plain);
    await expect(page.locator('#artwork-image-bg')).toHaveAttribute('style', /scale\(1\) translate\(0%, 0%\)/);
  });
}

test('a wobbly click makes a normal circle', async ({ page }) => {
  await openEditor(page);
  const b = await stageBox(page);
  const x = b.x + b.width * 0.75, y = b.y + b.height * 0.5;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 2, y);
  await page.mouse.up();
  const [kf] = await keyframes(page);
  expect(kf.radius).toBe(5);
  expect(kf.x).toBeCloseTo(75, 0);
});

test('dragging out a circle sets its edge under the mouse', async ({ page }) => {
  await openEditor(page);
  const b = await stageBox(page);
  await page.mouse.move(b.x + b.width * 0.6, b.y + b.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.7, b.y + b.height * 0.5, { steps: 10 });
  await page.mouse.up();
  const [kf] = await keyframes(page);
  expect(Math.abs(kf.radius - 10 * Math.sqrt(b.width / b.height))).toBeLessThan(0.5);
});

test('polygon handles can be dragged, and deleted with a double-click', async ({ page }) => {
  const points = [{ x: 40, y: 40 }, { x: 60, y: 40 }, { x: 60, y: 60 }, { x: 40, y: 60 }];
  await openEditor(page, project({ type: 'polygon', x: 50, y: 50, zoom: 1.5, points }));
  const centre = async (i: number) => {
    let h: any = null; // the handles are drawn anew at times: ask again when one is just being replaced
    await expect.poll(async () => (h = await page.locator(`[data-pt-idx="${i}"]`).boundingBox())).not.toBeNull();
    return [h.x + h.width / 2, h.y + h.height / 2] as const;
  };
  const b = await stageBox(page);
  const [x, y] = await centre(0);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - b.width * 0.15, y, { steps: 5 });
  await page.mouse.up();
  expect(Math.abs((await keyframes(page))[0].points[0].x - 30)).toBeLessThan(0.5);

  await page.mouse.dblclick(...(await centre(2)));
  await expect.poll(async () => (await keyframes(page))[0].points.length).toBe(3);
});
