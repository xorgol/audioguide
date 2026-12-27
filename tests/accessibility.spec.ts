import { test, expect, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.use({ storageState: { cookies: [], origins: [] } });
const saved = async (page: Page) => { await page.waitForTimeout(450); return page.evaluate(() => JSON.parse(localStorage.getItem('emuse_audioguide_autosave')!)); };
const parts = (page: Page) => page.locator('.part');
const time = (page: Page) => page.evaluate(() => (window as any).player.currentTime);
const problems = async (page: Page) => (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice']).exclude('model-viewer').analyze())
  .violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 4).join(', ')}`);
// Controls that are smaller than a fingertip. A hidden or disabled one does not count, nor does a box inside a label that is large enough.
const small = (page: Page, size: number) => page.locator('button, select, a, input:not([type=file]), summary').evaluateAll((all, least) => all.flatMap((c) => {
  const box = ((c as HTMLInputElement).type === 'radio' || (c as HTMLInputElement).type === 'checkbox' ? c.closest('label') || c : c).getBoundingClientRect();
  if (!(c as HTMLElement).offsetParent || !box.width || c.closest('.keyframe-item, .cue-grid, #skip')) return [];
  return Math.round(box.height) < least || (c.tagName === 'BUTTON' && Math.round(box.width) < least) ? [`${c.id || c.className || c.textContent} ${Math.round(box.width)}x${Math.round(box.height)}`] : [];
}), size);

async function start(page: Page) {
  await page.goto('/editor.html');
  await page.setInputFiles('#picture-file', 'carmignano.png');
  await page.fill('#simple-text', 'This is the palace garden.\n\nLook at the big vase in the middle.\n\nNow you can go on.');
  await page.click('#simple-add');
  await expect(parts(page)).toHaveCount(3);
}

test('the transcript can be played from any sentence with the keyboard', async ({ page }) => {
  await page.goto('/player.html');
  await page.click('#toggle-display');
  const sentences = page.locator('.sentence');
  await expect.poll(() => sentences.count()).toBeGreaterThan(5);
  await expect(page.locator('.sentence[tabindex="0"]')).toHaveCount(1); // one stop, however long the text is
  await page.locator('#toggle-display').focus();
  await page.keyboard.press('Tab');
  await expect(sentences.first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowUp');
  await expect(sentences.nth(1)).toBeFocused();
  const at = await sentences.nth(1).locator('.word').first().evaluate((w: HTMLElement) => +w.dataset.start!);
  for (const key of ['Enter', ' ']) {
    await page.evaluate(() => { (window as any).player.pause(); (window as any).player.seek(0); });
    await page.keyboard.press(key);
    await expect.poll(() => time(page)).toBeGreaterThanOrEqual(at);
    expect(await time(page)).toBeLessThan(at + 3);
    expect(await page.evaluate(() => (window as any).player.paused)).toBe(false);
  }
  await page.keyboard.press('End');
  await expect(sentences.last()).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('.em-seek')).toBeFocused();
  await expect(page.locator('.em-seek')).toHaveAttribute('aria-valuetext', /^\d\d:\d\d \/ \d\d:\d\d$/);
});

test('the information of a guide opens, says so, and closes with Escape', async ({ page }) => {
  await page.goto('/player.html');
  const info = page.locator('#toggle-info');
  await expect(info).toHaveAttribute('aria-expanded', 'false');
  await info.click();
  await expect(info).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#info-drawer')).toBeVisible();
  await page.locator('.em-play').focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('#info-drawer')).toBeHidden();
  await expect(info).toHaveAttribute('aria-expanded', 'false');
  await expect(info).toBeFocused();
});

test('with reduced motion the picture jumps instead of gliding', async ({ page }) => {
  const zooms = async () => {
    await page.goto('/player.html?project=shepherds/audioguide.json');
    await expect.poll(() => page.evaluate(() => (window as any).annotations?.length || 0)).toBeGreaterThan(0);
    const [a, b] = await page.evaluate(() => { const k = (window as any).annotations.flatMap((x: any) => x.keyframes.slice(1).map((n: any, i: number) => [x.keyframes[i], n])).find(([p, n]: any) => Math.abs(p.zoom - n.zoom) > 0.5 && n.time > p.time); return k; });
    await page.evaluate((t) => (window as any).player.seek(t), a.time + (b.time - a.time) * 0.3);
    await page.waitForTimeout(300);
    const now = await page.locator('#artwork-image-bg').evaluate((i: HTMLElement) => +(/scale\(([\d.]+)\)/.exec(i.style.transform)?.[1] ?? 1));
    return [a.zoom, b.zoom, now, await page.locator('#artwork-image-bg').evaluate((i) => getComputedStyle(i).transitionDuration)];
  };
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const [from, , gliding] = await zooms() as any;
  expect(gliding).not.toBe(from);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const [a, b, now, transition] = await zooms() as any;
  expect([a, b]).toContain(now);
  expect(transition).toBe('0s');
});

test('the pages have landmarks, headings and enough contrast', async ({ page }) => {
  test.slow();
  await page.goto('/player.html');
  await expect.poll(() => page.locator('.sentence').count()).toBeGreaterThan(0);
  await page.click('#toggle-display');
  await page.click('#toggle-info');
  expect(await problems(page), 'player').toEqual([]);
  for (const where of ['/index.html', '/tour.html']) { await page.goto(where); await page.waitForTimeout(200); expect(await problems(page), where).toEqual([]); }
  await start(page);
  await expect(page.locator('h1')).toHaveText('Audioguide Studio');
  await expect(page.locator('main, [role=main]')).toHaveCount(1);
  expect(await page.locator('h1, h2, h3').evaluateAll((all) => all.filter((h) => !h.textContent!.trim()).length)).toBe(0);
  expect(await problems(page), 'simple').toEqual([]);
  for (const open of ['#publish', '#my-guides', '.rec-open', '#lang-add']) {
    await page.locator(`${open}:visible`).first().click();
    await page.waitForTimeout(100);
    expect(await problems(page), open).toEqual([]);
    await page.keyboard.press('Escape');
  }
  await page.click('#view-toggle');
  await page.setViewportSize({ width: 1280, height: 2400 }); // tall, so that no field is half under the bar at the bottom
  for (const tab of ['annotate', 'info', 'script', 'media', 'audio', 'text']) { await page.click(`#tabbtn-${tab}`); expect(await problems(page), tab).toEqual([]); }
});

test('Escape goes back from each panel to the button that opened it', async ({ page }) => {
  await start(page);
  for (const [button, panel] of [['#publish', '#publish-panel'], ['#my-guides', '#guides-panel'], ['#part-script .rec-open', '#rec-panel'], ['#lang-add', '#lang-flow']]) {
    await page.locator(button).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator(panel)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator(panel)).toBeHidden();
    await expect(page.locator(button)).toBeFocused();
    expect(await page.locator(button).evaluate((b) => getComputedStyle(b).outlineStyle)).toBe('solid');
  }
});

test('the first Tab offers a way past the preview', async ({ page }) => {
  await start(page);
  await page.reload();
  await expect(parts(page)).toHaveCount(3);
  await page.keyboard.press('Tab');
  await expect(page.locator('#skip')).toBeFocused();
  expect((await page.locator('#skip').boundingBox())!.y).toBeGreaterThanOrEqual(0);
  await page.keyboard.press('Enter');
  await expect(page.locator('#undo-action')).toBeFocused();
});

test('deleting a part says so and can be undone, until something else changes', async ({ page }) => {
  await start(page);
  await parts(page).nth(1).locator('.p-point').click();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  const before = await saved(page);
  await parts(page).nth(1).locator('.p-del').click();
  await expect(parts(page)).toHaveCount(2);
  await expect(page.locator('#toast[role=status]')).toContainText('Part 2 deleted.');
  await expect(parts(page).nth(1).locator('.p-del')).toBeFocused();
  const [button, message] = [await parts(page).nth(1).locator('.p-del').boundingBox(), await page.locator('#toast').boundingBox()];
  expect(button!.y + button!.height).toBeLessThanOrEqual(message!.y); // not behind the message
  await page.waitForTimeout(500); // the save that follows every click leaves it there
  await page.click('#toast button');
  await expect(parts(page)).toHaveCount(3);
  await expect(page.locator('#toast')).toBeEmpty();
  const after = await saved(page);
  const spots = (p: any) => p.annotations.map((a: any) => a.keyframes.map((k: any) => [k.time, k.x, k.y, k.zoom, k.type]));
  expect([after.timing, spots(after)]).toEqual([before.timing, spots(before)]);

  await parts(page).nth(2).locator('.p-del').click();
  await expect(page.locator('#toast')).toContainText('Part 3 deleted.');
  await page.fill('#simple-title', 'The garden');
  await expect(page.locator('#toast')).toBeEmpty();
  for (let left = 2; left; left--) { await parts(page).first().locator('.p-del').click(); await expect(parts(page)).toHaveCount(left - 1); }
  await expect(page.locator('#simple-text')).toBeFocused();
});

test('Undo and Redo say what they did', async ({ page }) => {
  await start(page);
  const said = page.locator('#undo-said[role=status]');
  await page.click('#redo-action');
  await expect(said).toHaveText('Nothing to redo.');
  await page.click('#undo-action');
  await expect(said).toHaveText('Undone.');
  await page.click('#redo-action');
  await expect(said).toHaveText('Redone.');
  await expect(parts(page)).toHaveCount(3);
  for (let i = 0; i < 6; i++) await page.click('#undo-action');
  await expect(said).toHaveText('Nothing to undo.');
});

test('the editor says when the work is saved', async ({ page }) => {
  await start(page);
  await expect(page.locator('#saved-note')).toHaveText('Saved ✓');
  await page.locator('#simple-title').pressSequentially('A');
  await expect(page.locator('#saved-note')).toHaveText('Saving…');
  await expect(page.locator('#saved-note')).toHaveText('Saved ✓');
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new Error('full'); }; });
  await page.fill('#simple-title', 'Another');
  await expect(page.locator('#saved-note')).toHaveText('Not saved');
  await expect(page.locator('#save-status')).toBeVisible();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
  test('everything can be tapped', async ({ page }) => {
    await page.goto('/player.html');
    await expect.poll(() => page.locator('.sentence').count()).toBeGreaterThan(0);
    expect(await small(page, 44), 'player').toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await page.goto('/tour.html');
    expect(await small(page, 44), 'tour').toEqual([]);
    await start(page);
    expect(await small(page, 44), 'simple').toEqual([]);
    expect((await parts(page).nth(1).locator('.p-del').boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.click('#view-toggle');
    for (const tab of ['annotate', 'info', 'script', 'media', 'audio', 'text']) { await page.click(`#tabbtn-${tab}`); expect(await small(page, 44), tab).toEqual([]); }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  });
});
