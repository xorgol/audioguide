import { test, expect, devices, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.use({ storageState: { cookies: [], origins: [] } });
const { defaultBrowserType, ...phone } = devices['Pixel 7'];
const saved = async (page: Page) => { await page.waitForTimeout(450); return page.evaluate(() => JSON.parse(localStorage.getItem('emuse_audioguide_autosave')!)); };
const parts = (page: Page) => page.locator('.part');
const step = (page: Page) => page.locator('#path [aria-current]');
const zoomAt = (page: Page, t: number) => page.evaluate(async (time) => {
  (window as any).player.seek(time);
  await new Promise((r) => setTimeout(r, 250));
  return +(/scale\(([\d.]+)\)/.exec((document.querySelector('#artwork-image-bg') as HTMLElement).style.transform)?.[1] ?? 1);
}, t);

async function start(page: Page) {
  await page.goto('/editor.html');
  await expect(step(page)).toHaveText('Picture');
  await page.setInputFiles('#picture-file', 'carmignano.png');
  await expect(page.locator('#artwork-image-bg')).toBeVisible();
  await expect(step(page)).toHaveText('Write');
  await page.fill('#simple-text', 'This is the palace garden.\n\nLook at the big vase in the middle.\n\nNow you can go on.');
  await page.click('#simple-add');
  await expect(parts(page)).toHaveCount(3);
  await expect(step(page)).toHaveText('Point');
}
const tapPicture = async (page: Page, x: number, y: number) => {
  const box = (await page.locator('#artwork-stage').boundingBox())!;
  await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
};

test('from a picture to a published guide', async ({ page, context }) => {
  await start(page);
  await tapPicture(page, 0.2, 0.2); // nothing happens unless a part is pointing
  expect((await saved(page)).annotations).toEqual([]);

  const vase = parts(page).nth(1);
  await vase.locator('.p-point').click();
  await expect(page.locator('#point-banner')).toBeVisible();
  await tapPicture(page, 0.5, 0.55);
  await expect(page.locator('#point-banner')).toBeHidden();
  await vase.locator('.p-look').selectOption('circle blur');
  await vase.locator('.p-point').click(); // stop pointing
  await expect(vase.locator('.p-point')).toHaveText('✓ Points at it');
  await expect(step(page)).toHaveText('Listen');

  const p = await saved(page), [a, b, c] = p.timing.clips;
  const mid = (x: any) => (x.start + x.end) / 2;
  expect(await zoomAt(page, mid(a))).toBe(1);
  expect(await zoomAt(page, mid(b))).toBe(2);
  expect(await zoomAt(page, mid(c))).toBe(1);
  const focus = p.annotations[0].keyframes.filter((k: any) => k.zoom === 2);
  expect(focus).toHaveLength(2);
  expect(focus[0].x).toBeCloseTo(50, 0);
  expect(focus[0]).toMatchObject({ type: 'circle', effect: 'blur' });

  await page.fill('#simple-title', 'The garden');
  await page.click('#simple-listen');
  await expect(page.locator('#simple-listen')).toHaveText('Pause');
  await page.click('#publish');
  await expect(page.locator('#publish-link')).toBeDisabled(); // the picture was uploaded
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#publish-html')]);
  const path = test.info().outputPath('guide.html');
  await file.saveAs(path);
  await page.click('#publish-close');
  await expect(page.locator('#path-hint')).toContainText('Published');
  const visitor = await context.newPage();
  await visitor.goto('file://' + path);
  await expect(visitor.locator('#artwork-title')).toHaveText('The garden');
  await visitor.evaluate((t) => (window as any).player.seek(t), mid(b));
  await expect(visitor.locator('#subtitle-container')).toContainText('vase');
});

test('what a part points at goes with it when parts are moved, rewritten or deleted', async ({ page }) => {
  await start(page);
  const middle = async (n: number) => { const c = (await saved(page)).timing.clips[n]; return (c.start + c.end) / 2; };
  for (const [n, x] of [[0, 0.3], [2, 0.7]]) {
    await parts(page).nth(n).locator('.p-point').click();
    await tapPicture(page, x, 0.5);
    await parts(page).nth(n).locator('.p-point').click();
  }
  const shown = async () => { const out = []; for (let i = 0; i < await parts(page).count(); i++) out.push(await zoomAt(page, await middle(i))); return out; };
  expect(await shown()).toEqual([2, 1, 2]);
  await parts(page).nth(0).locator('.p-down').click();
  await expect(parts(page).nth(0).locator('textarea')).toHaveValue(/big vase/);
  expect(await shown()).toEqual([1, 2, 2]);
  await parts(page).nth(0).locator('textarea').fill('This one is now very much longer than it was before, because there is so much more to say about this lovely big vase.');
  await parts(page).nth(0).locator('textarea').blur();
  expect(await shown()).toEqual([1, 2, 2]);
  await parts(page).nth(1).locator('.p-del').click();
  await expect(parts(page)).toHaveCount(2);
  expect(await shown()).toEqual([1, 2]);
  await parts(page).nth(1).locator('.p-point').click();
  await parts(page).nth(1).locator('.p-clear').click();
  expect((await saved(page)).annotations).toEqual([]);
});

test('typing in a part and pressing a button right after does both', async ({ page }) => {
  await start(page);
  await parts(page).nth(1).locator('textarea').fill('Other words about the vase.');
  await parts(page).nth(1).locator('.p-point').click();
  await expect(page.locator('#point-banner')).toBeVisible();
  expect((await saved(page)).timing.words.map((w: any) => w.word).join(' ')).toContain('Other words about the vase.');
});

test('a part can be recorded, which leaves the others and what it points at alone', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext(), osc = ctx.createOscillator(), out = ctx.createMediaStreamDestination();
      osc.connect(out); osc.start();
      return out.stream;
    };
  });
  await start(page);
  const part = parts(page).nth(1);
  await part.locator('.p-point').click();
  await tapPicture(page, 0.5, 0.5);
  await part.locator('.p-rec').click();
  await expect(part.locator('.p-rec')).toHaveText('Stop');
  await page.waitForTimeout(1200);
  await part.locator('.p-rec').click();
  await expect(part.locator('.p-name')).toContainText('your recording');
  const kind = await page.evaluate(async () => { // in a format that plays everywhere
    const src = JSON.parse(localStorage.getItem('emuse_audioguide_autosave')!).audioTracks.at(-1).src.split(':').pop();
    const db: any = await new Promise((ok) => { const r = indexedDB.open('emuse_audioguide_files'); r.onsuccess = () => ok(r.result); }), s = db.objectStoreNames[0];
    return new Promise((ok) => { const r = db.transaction(s).objectStore(s).get(src); r.onsuccess = () => ok(r.result.blob.type); });
  });
  expect(kind).toBe('audio/mpeg');
  await expect(part.locator('.p-point')).toHaveText('✓ Points at it');
  await expect(page.locator('#simple-voice')).toHaveValue('mixed');
  const [a, b, c] = (await saved(page)).timing.clips;
  expect(b.start).toBeGreaterThanOrEqual(a.end);
  expect(c.start).toBeGreaterThanOrEqual(b.end);
  await expect(parts(page).nth(2).locator('.p-point')).toHaveText('Point at it');
});

test('a second picture takes over from the part it is given to', async ({ page }) => {
  await start(page);
  await page.setInputFiles('#picture-file', { name: 'dot.gif', mimeType: 'image/gif', buffer: Buffer.from('R0lGODlhAQABAAAAACwAAAAAAQABAAA=', 'base64') });
  await expect(page.locator('.picture-row')).toHaveCount(2);
  await page.locator('.picture-row select').nth(1).selectOption({ label: 'part 3' });
  const p = await saved(page), at = p.timing.clips[2].start;
  expect(p.mediaCues.map((c: any) => c.start)).toEqual([0, at]);
  expect(p.mediaCues[0].end).toBe(at);
});

test('guides made in the advanced view keep their effects until something else is chosen', async ({ page }) => {
  await page.goto('/editor.html');
  await page.click('#example-shepherds');
  await expect(parts(page)).toHaveCount(7);
  await expect(parts(page).nth(0).locator('.p-point')).toHaveText('Point at it');
  await expect(parts(page).nth(1).locator('.p-point')).toHaveText('✓ Points at it');
  const before = (await saved(page)).annotations;
  await page.click('#lang-chip-it');
  await expect(parts(page).nth(1).locator('textarea')).toHaveValue(/Gesù/);
  await page.click('#lang-chip-en');
  await page.click('#view-toggle');
  await page.click('#view-toggle');
  expect((await saved(page)).annotations).toEqual(before);
});

test('the simple view has no accessibility problems', async ({ page }) => {
  await start(page);
  await parts(page).nth(0).locator('.p-point').click();
  await tapPicture(page, 0.4, 0.4);
  const check = async () => (await new AxeBuilder({ page }).include('#control-pane').withTags(['wcag2a', 'wcag2aa']).analyze()).violations.map((v) => [v.id, v.nodes.map((n) => n.html.slice(0, 90))]);
  expect(await check()).toEqual([]);
  await page.click('#publish');
  expect(await check()).toEqual([]);
});

test.describe('on a phone', () => {
  test.use(phone);
  test('writing, pointing and publishing fit on the screen', async ({ page }) => {
    await start(page);
    await parts(page).nth(0).locator('.p-point').tap();
    const box = (await page.locator('#artwork-stage').boundingBox())!;
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect(parts(page).nth(0).locator('.p-point')).toHaveClass(/on/);
    await expect(page.locator('#publish')).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await page.tap('#publish');
    await expect(page.locator('#publish-html')).toBeInViewport({ ratio: 1 });
  });
});

test('a part can be pointed at with the keyboard alone', async ({ page }) => {
  await start(page);
  const vase = parts(page).nth(1);
  await vase.locator('.p-point').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#viewport-container')).toBeFocused();
  await page.keyboard.press('ArrowRight'); // appears in the middle
  for (const key of ['ArrowRight', 'ArrowRight', 'Shift+ArrowUp', '+', '+', '-']) await page.keyboard.press(key);
  await expect(page.locator('#point-said')).toHaveText('54% from the left, 40% from the top, size 13');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter'); // done at once, without losing the last step
  await expect(vase.locator('.p-point')).toBeFocused();
  await expect(vase.locator('.p-point')).toHaveText('✓ Points at it');
  const keys = (await saved(page)).annotations[0].keyframes.filter((k: any) => k.zoom === 2);
  expect(keys).toHaveLength(2);
  expect(keys[0]).toMatchObject({ x: 52, y: 40, radius: 13, type: 'circle' });

  await parts(page).nth(0).locator('.p-point').press('Enter');
  await page.keyboard.press('Escape');
  await expect(parts(page).nth(0).locator('.p-point')).toHaveText('Point at it');
  await expect(page.locator('#viewport-container')).not.toHaveAttribute('tabindex');
});

test('Enter finishes pointing, whether or not something was pointed at, also when held down', async ({ page }) => {
  await start(page);
  const button = parts(page).nth(1).locator('.p-point'), pointing = page.locator('body.pointing');
  for (const open of [() => button.click(), () => button.press('Enter')]) {
    await open();
    await expect(pointing).toHaveCount(1);
    await page.keyboard.press('Enter');
    await expect(pointing).toHaveCount(0);
    await expect(button).toBeFocused();
    await expect(button).toHaveText('Point at it');
  }
  for (let i = 0; i < 4; i++) await page.keyboard.down('Enter'); // held: starts, once
  await page.keyboard.up('Enter');
  await expect(pointing).toHaveCount(1);
  await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 4; i++) await page.keyboard.down('Enter'); // held: stops, once
  await page.keyboard.up('Enter');
  await expect(pointing).toHaveCount(0);
  await expect(button).toHaveText('✓ Points at it');
});

test('Enter finishes pointing however it is sent', async ({ page }) => {
  await start(page);
  const button = parts(page).nth(1).locator('.p-point'), pointing = page.locator('body.pointing');
  const cdp = await page.context().newCDPSession(page), code = { windowsVirtualKeyCode: 13 }, key = { key: 'Enter', code: 'Enter', ...code };
  const down = { type: 'keyDown', ...key }, char = { type: 'char', text: '\r', ...key }, up = { type: 'keyUp', ...key };
  const ways: any[][] = [
    [{ ...down, text: '\r' }, up], [{ ...down, type: 'rawKeyDown' }, char, up],
    [down, char, up], [{ ...down, text: '\r' }, char, up], [down, up, char], // the character reaches whatever has the focus by then
    [{ type: 'keyDown', text: '\r', ...code }, { type: 'keyUp', ...code }], [{ type: 'keyDown', key: '\n', text: '\n' }, { type: 'keyUp', key: '\n' }], // the key without its name
  ];
  for (const way of ways) {
    await button.click();
    await expect(pointing).toHaveCount(1);
    for (const event of way) await cdp.send('Input.dispatchKeyEvent', event);
    await page.waitForTimeout(60);
    expect(await pointing.count(), JSON.stringify(way)).toBe(0);
    await expect(button).toBeFocused();
    await page.keyboard.press('Enter'); // and the button still works from the keyboard
    await expect(pointing).toHaveCount(1);
    await page.keyboard.press('Escape');
  }
});

test('a page only asks for the sound of the guide it opens', async ({ page, context }) => {
  await start(page);
  await saved(page);
  const asked: string[] = [];
  context.on('request', (r) => { if (r.url().includes('demo.mp3')) asked.push(r.url()); });
  await page.reload();
  await expect(parts(page)).toHaveCount(3);
  await page.goto('/player.html?project=shepherds/audioguide.json');
  await expect.poll(() => page.evaluate(() => (window as any).player.duration)).toBeGreaterThan(20);
  expect(asked).toEqual([]);
});

test('the buttons at the top fit on narrow phones, in both views', async ({ page }) => {
  await page.goto('/editor.html');
  for (const width of [375, 360, 320]) {
    await page.setViewportSize({ width, height: 700 });
    for (const view of ['Simple view', 'Advanced']) { // what the button says after the click
      await page.click('#view-toggle');
      await expect(page.locator('#view-toggle')).toHaveText(view);
      expect(await page.locator('.top-tools button').evaluateAll((all) => Math.max(...all.map((b) => b.getBoundingClientRect().right))), `${width} ${view}`).toBeLessThanOrEqual(width);
    }
  }
});

test('a part says so when its natural voice still reads the old text', async ({ page }) => {
  await page.goto('/editor.html');
  const old = page.locator('.old-voice:visible'), notes = page.locator('#publish-notes');
  for (const [demo, first] of [['#example-garden', false], ['#example-shepherds', true]] as const) {
    if (!first) { await page.click(demo); await expect(parts(page).first()).toBeVisible(); await expect(old).toHaveCount(0); await page.click('#my-guides'); await page.click('#new-project'); continue; }
    await page.click(demo);
  }
  await expect(page.locator('#simple-voice')).toHaveValue(/^natural:/);
  await expect(old).toHaveCount(0);
  const text = parts(page).nth(1).locator('textarea'), was = await text.inputValue();
  await text.fill('Something else, in two sentences. This is the other one.');
  await expect(old).toHaveText('The voice still says the old text. Record this part, or choose another voice for the guide.');
  await text.fill(was); // as it was: nothing to say
  await expect(old).toHaveCount(0);
  await text.fill('Something else, in two sentences. This is the other one.');
  await text.blur();

  // In another language it is still counted when publishing, and both halves of a split part keep the note.
  await page.click('#lang-chip-it');
  await expect(old).toHaveCount(0);
  await page.click('#publish');
  await expect(notes).toContainText('English: 1 part where the voice still says the old text.');
  await page.click('#publish-close');
  await page.click('#lang-chip-en');
  await text.evaluate((t: HTMLTextAreaElement) => { t.focus(); const at = t.value.indexOf('This'); t.setSelectionRange(at, at); });
  await parts(page).nth(1).locator('.p-split').click();
  await expect(old).toHaveCount(2);
  await page.click('#view-toggle');
  await page.click('#tabbtn-script');
  await expect(old).toHaveCount(2);
  await expect(old.first()).toContainText('Record this clip');
  await page.click('#view-toggle');

  await page.selectOption('#simple-voice', 'device:');
  await expect(old).toHaveCount(0);
  await page.click('#publish');
  await expect(notes).not.toContainText('old text');
});

test('a natural voice made elsewhere is kept, and never asked for again', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (r) => { if (r.url().includes('api/speak')) asked.push(r.url()); });
  await page.goto('/editor.html');
  await page.click('#example-shepherds');
  await expect(page.locator('#simple-voice')).toHaveValue(/^natural:/);
  const voices = async () => (await saved(page)).audioTracks.map((t: any) => [t.src, t.natural]);
  const before = await voices();
  await page.locator('#simple-voice').dispatchEvent('change');
  await page.click('#view-toggle');
  await page.locator('.sc-voice').first().dispatchEvent('change');
  expect(await voices()).toEqual(before);
  expect(asked).toEqual([]);
  await expect(page.locator('#studio-status')).toBeHidden();
});

for (const size of [{ width: 1280, height: 800 }, { width: 390, height: 760 }]) {
  test(`what has the focus is not behind the bottom bar at ${size.width}px`, async ({ page }) => {
    await page.setViewportSize(size);
    await start(page);
    const hidden = async () => page.evaluate(async () => {
      const out: string[] = [], bar = document.querySelector('#publish-bar')!;
      document.querySelector('#control-pane')!.scrollTop = 0;
      for (const e of document.querySelectorAll<HTMLElement>('#control-pane input, #control-pane select, #control-pane textarea, #control-pane button')) {
        if (!e.getClientRects().length || (e as any).disabled || bar.contains(e)) continue;
        e.focus();
        await new Promise((r) => requestAnimationFrame(r));
        if (document.activeElement === e && e.getBoundingClientRect().bottom > bar.getBoundingClientRect().top + 1) out.push(e.id || e.className);
      }
      return out;
    });
    expect(await hidden()).toEqual([]);
  });
}

test('the step and the button to publish have names of their own', async ({ page }) => {
  await start(page);
  await expect(page.getByRole('button', { name: 'Publish', exact: true })).toHaveCount(1);
  await expect(page.locator('#path-0')).toHaveAccessibleName('Step 1: Picture, done');
  await expect(page.locator('#path-4')).toHaveAccessibleName('Step 5: Publish');
});

test('after a click on “Point at it”, the arrow keys move the circle and the space bar keeps it', async ({ page }) => {
  await start(page);
  const vase = parts(page).nth(1);
  await vase.locator('.p-point').click();
  await expect(page.locator('#viewport-container')).toBeFocused();
  for (const key of ['ArrowRight', 'ArrowRight', 'Space']) await page.keyboard.press(key);
  await expect(vase.locator('.p-point')).toHaveText('✓ Points at it');
  await expect(vase.locator('.p-point')).toBeFocused();
  await expect(page.locator('body')).not.toHaveClass(/pointing/);
  expect(await page.evaluate(() => (document.querySelector('#simple-listen') as HTMLElement).textContent)).toBe('Listen from the start'); // not playing
  expect((await saved(page)).annotations[0].keyframes.some((k: any) => k.zoom === 2 && k.x === 52)).toBe(true);
});

test('the link to a guide is compressed, opens the guide, and says when it is long', async ({ page, context }) => {
  await page.goto('/editor.html');
  await page.click('#example-shepherds');
  await expect(page.locator('#simple-title')).toHaveValue(/Shepherds/);
  await page.click('#publish');
  await expect(page.locator('#publish-link-note')).toContainText('some messaging apps cut it');
  const [guide] = await Promise.all([context.waitForEvent('page'), page.click('#publish-link')]);
  await expect(guide.locator('#artwork-title')).toContainText('Shepherds');
  expect(guide.url()).toContain('#guide=');
  expect(guide.url().length).toBeLessThan(20000);
});
