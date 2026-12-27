import { test, expect } from '@playwright/test';

test('every page has the look of E-MUSE, and a downloaded guide keeps it without a connection', async ({ page }) => {
  for (const url of ['/index.html', '/editor.html', '/tour.html', '/player.html']) {
    await page.goto(url);
    expect(await page.evaluate(async () => { await document.fonts.load('600 16px "DM Sans"'); return document.fonts.check('600 16px "DM Sans"') && getComputedStyle(document.body).fontFamily; }), url).toContain('DM Sans');
  }
  await page.goto('/tour.html');
  const { guide, tour } = await page.evaluate(async () => {
    const { guidePage } = await import('/page.js' as any), { welcomePage } = await import('/tour.js' as any);
    const brand = await (await fetch('/brand.css')).text();
    return {
      guide: (await guidePage({ metadata: { title: 'Vase' }, audioTracks: [{ src: 'stored-file:none' }] }, () => false, async () => ({ data: {}, failed: [] }))).html,
      tour: welcomePage({ title: 'Tour', about: '', version: '1', bytes: 0, stops: [{ slug: 'a', title: 'Vase', titles: { en: 'Vase' }, labels: { en: 'English' }, main: 'en' }] }, brand),
    };
  });
  for (const html of [guide, tour]) {
    expect(html).toContain('@font-face');
    expect(html).not.toMatch(/<link|brand\.css|favicon/);
  }
});
