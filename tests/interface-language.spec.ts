import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'fs';

const read = (file: string) => readFileSync(file, 'utf8');
const LANGUAGES = ['it', 'fr', 'de', 'es'];
const SCRIPTS = ['series.js', 'translate.js', 'recordings.js', 'sheet.js', 'crop.js', 'i18n.js'], PAGES = ['index.html', 'editor.html', 'tour.html'];
// The same in every language, so not in ui/.
const SAME = new Set(['FX{0}', 'Part {0}{1}', 'narration.mp3', 'Zoom', 'E-MUSE', 'https://…', 'it, en, fr...', 'https://www.example.org/tour/', 'https://en.wikipedia.org/wiki/… Bust of a young man', 'Audioguide Studio']);
const words = (page: Page, code: string) => page.evaluate(async (c) => (await import(`/ui/${c}.js` as any)).default as Record<string, string>, code);

// Every text the scripts ask for: t('…'), t`…${x}…` and both of tn(n, '…', '…').
function asked(source: string) {
  const found = new Set<string>(), string = String.raw`'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"`;
  const plain = (s: string) => s.replace(/\\(.)/g, '$1');
  for (const m of source.matchAll(new RegExp(String.raw`\bt\(\s*(?:${string})`, 'g'))) found.add(plain(m[1] ?? m[2]));
  for (const m of source.matchAll(new RegExp(String.raw`\btn\([^'"\n]*?(?:${string}),\s*(?:${string})`, 'g'))) { found.add(plain(m[1] ?? m[2])); found.add(plain(m[3] ?? m[4])); }
  for (const m of source.matchAll(/\bt`/g)) {
    let text = '', holes = 0, depth = 0;
    for (let i = m.index! + 2; ; i++) {
      if (!depth && source[i] === '`') break;
      if (!depth && source.startsWith('${', i)) { text += `{${holes++}}`; depth = 1; i++; } else if (depth) depth += source[i] === '{' ? 1 : source[i] === '}' ? -1 : 0;
      else text += source[i];
    }
    found.add(text);
  }
  return found;
}

test('every text has a translation in every language, with the same gaps to fill', async ({ page }) => {
  await page.goto('/index.html');
  const texts = new Set<string>();
  for (const file of SCRIPTS) asked(read(file)).forEach((k) => texts.add(k));
  for (const file of PAGES) for (const [, script] of read(file).matchAll(/<script type="module">([^]*?)<\/script>/g)) asked(script).forEach((k) => texts.add(k));
  expect(texts.size).toBeGreaterThan(450);
  // And the texts in the pages themselves, read as i18n.js does.
  const pages = PAGES.map((file) => read(file).replace(/<script[^]*?<\/script>|<style[^]*?<\/style>/g, ''));
  const gaps = (s: string) => (s.match(/\{\d\}|<\/?\w+/g) || []).sort().join();
  for (const code of LANGUAGES) {
    const dictionary = await words(page, code);
    expect([...texts].filter((k) => !SAME.has(k) && !Object.hasOwn(dictionary, k)), `${code}: texts of the scripts`).toEqual([]);
    expect(Object.entries(dictionary).filter(([k, v]) => !v.trim() || gaps(k) !== gaps(v)).map(([k]) => k), `${code}: gaps`).toEqual([]);
    const missing = await page.evaluate(([list, known]) => list.flatMap((html) => {
      const flat = (s: string) => s.replace(/\s+/g, ' ').trim(), has = new Set(known), out: string[] = [];
      const check = (s: string) => { if (/[A-Za-z]{2}/.test(s) && !has.has(flat(s))) out.push(flat(s)); };
      const visit = (node: Element) => {
        for (const name of ['placeholder', 'title', 'aria-label', 'alt']) if (node.hasAttribute(name)) check(node.getAttribute(name)!);
        if (node.children.length && has.has(flat(node.innerHTML))) return;
        for (const child of node.childNodes) if (child.nodeType === 1) visit(child as Element); else if (child.nodeType === 3) check((child as Text).data);
      };
      visit(new DOMParser().parseFromString(html, 'text/html').documentElement);
      return out;
    }), [pages, [...Object.keys(dictionary), ...SAME]]);
    expect(missing, `${code}: texts of the pages`).toEqual([]);
  }
});

test('the language of the menus is chosen in the settings, and leaves the guide as it is', async ({ page }) => {
  await page.goto('/editor.html');
  await page.click('#view-toggle');
  await page.fill('#simple-title', 'Picture');
  await page.locator('#simple-title').blur();
  await page.click('#settings');
  await expect(page.locator('#ui-language')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#settings-dialog')).toBeHidden();
  await expect(page.locator('#settings')).toBeFocused();
  await page.click('#settings');
  await page.selectOption('#ui-language', 'it');
  await page.click('#settings-ok');
  await expect(page.locator('html')).toHaveAttribute('lang', 'it');
  await expect(page.locator('#my-guides')).toHaveText('Le mie guide');
  await expect(page.locator('#settings')).toHaveAttribute('aria-label', 'Impostazioni');
  await expect(page.locator('#settings')).toBeFocused();
  await expect(page.locator('#simple-title')).toHaveValue('Picture');
  // The other pages follow, and the choice can be taken back.
  await page.goto('/tour.html');
  await expect(page.locator('h1')).toHaveText('Crea un percorso');
  await page.click('#settings');
  await page.selectOption('#ui-language', '');
  await page.click('#settings-ok');
  await expect(page.locator('h1')).toHaveText('Make a tour');
});

test('the menus start in the language of the browser', async ({ browser }) => {
  for (const [locale, title] of [['de-CH', 'Tour erstellen'], ['pt-BR', 'Make a tour']]) {
    const context = await browser.newContext({ locale }), page = await context.newPage();
    await page.goto('/tour.html');
    await expect(page.locator('h1'), locale).toHaveText(title);
    await context.close();
  }
});

test('the buttons at the top fit in every language, on phones and computers', async ({ browser }) => {
  for (const code of ['en', ...LANGUAGES]) {
    const context = await browser.newContext({ storageState: { cookies: [], origins: [{ origin: 'http://127.0.0.1:8181', localStorage: [{ name: 'emuse_interface_language', value: code }] }] } }), page = await context.newPage();
    for (const width of [320, 375, 1000, 1280]) {
      await page.setViewportSize({ width, height: 760 });
      await page.goto('/editor.html');
      for (const view of ['simple', 'advanced']) {
        if (view === 'advanced') await page.click('#view-toggle');
        const out = await page.evaluate(() => { const right = document.querySelector('.top-row')!.getBoundingClientRect().right; return [...document.querySelectorAll('.top-tools button')].filter((b) => b.getBoundingClientRect().right > right + 1 || b.scrollWidth > b.clientWidth + 1).map((b) => b.id); });
        expect(out, `${code}, ${width}, ${view}`).toEqual([]);
        if (view === 'advanced') await page.click('#view-toggle');
      }
    }
    await context.close();
  }
});

test('a layer can be named, and keeps its name in any language of the menus', async ({ page }) => {
  await page.goto('/editor.html');
  await expect(page.locator('#anno-layer-name')).toHaveAttribute('placeholder', 'Annotation 1');
  await page.fill('#anno-layer-name', 'The shepherds');
  await expect(page.locator('#anno-layer-select option')).toHaveText('The shepherds (0)');
  await page.fill('#anno-layer-name', '<b>Hats</b>');
  await expect(page.locator('.tl-label[data-kind="fx"]')).toContainText('<b>Hats</b>'); // as text
  await page.evaluate(() => localStorage.setItem('emuse_interface_language', 'it'));
  await page.waitForTimeout(500);
  await page.reload();
  await expect(page.locator('#anno-layer-select option')).toHaveText(['<b>Hats</b> (0)']);
  await page.click('#add-anno-layer');
  await expect(page.locator('#anno-layer-select option').last()).toHaveText('Annotazione 2 (0)');
  await page.selectOption('#anno-layer-select', '0');
  await page.fill('#anno-layer-name', '');
  await page.locator('#anno-layer-name').blur();
  await expect(page.locator('#anno-layer-select option').first()).toHaveText('Annotazione 1 (0)');
});
