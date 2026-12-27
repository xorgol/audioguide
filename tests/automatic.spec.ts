import { test, expect, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.use({ storageState: { cookies: [], origins: [] } });
const w = (word: string, start: number, end: number) => ({ word, start, end });
const guide = (more: any = {}) => ({
  version: 1, id: 'x', metadata: { title: 'The Vase', artist: 'Ann', language: 'en', description: 'About it.' },
  audioTracks: [{ src: 'silence:12' }, { id: 'v1', clip: 'c1', type: 'tts', ttsText: 'one two', start: 0 }, { id: 'v2', clip: 'c2', type: 'tts', ttsText: 'three four', start: 4 }],
  mediaCues: [{ id: 'm', type: 'image', src: 'carmignano.png', start: 0, end: 4 }, { id: 'n', type: 'image', src: 'carmignano.png', label: 'second', start: 4, end: 12 }],
  textCues: [{ id: 't', text: 'LOOK', start: 0, end: 11 }],
  timing: { words: [w('one', 0, 1), w('two', 1, 2), w('three', 4, 5), w('four', 5, 6)], clips: [{ id: 'c1', start: 0, end: 2, count: 2 }, { id: 'c2', start: 4, end: 6, count: 2 }] },
  languages: null, annotations: [], ...more,
});
// A translator that puts the language before each text. `can`: the languages it knows.
async function open(page: Page, project: any, { can = ['fi', 'fr'], voice = true, visitor = ['fi-FI'], fail = false } = {}) {
  await page.addInitScript(([can, voice, visitor, fail]: any) => {
    Object.defineProperty(navigator, 'languages', { get: () => visitor });
    Object.defineProperty(window, 'Translator', { configurable: true, value: {
      availability: async ({ sourceLanguage, targetLanguage }: any) => (sourceLanguage === 'en' && can.includes(targetLanguage) ? 'downloadable' : 'unavailable'),
      create: async ({ targetLanguage: to }: any) => { if (fail) throw new Error('no'); return { translate: async (t: string) => `${to.toUpperCase()} ${t} pitkä käännös`, destroy() {} }; },
    } });
    speechSynthesis.getVoices = () => (voice ? [{ lang: 'fi-FI', name: 'Satu', voiceURI: 'satu', localService: true, default: false }] : []) as any;
  }, [can, voice, visitor, fail] as const);
  await page.route('**/guide-under-test.json', (r) => r.fulfill({ json: project }));
  await page.goto('/player.html?project=guide-under-test.json');
}
const select = '#lang-select';

test('a visitor whose language is missing is offered a translation, marked as automatic', async ({ page }) => {
  await open(page, guide());
  await expect(page.locator('#auto-offer')).toHaveText('Suomi: Automaattinen käännös');
  await expect(page.locator(`${select} optgroup`)).toHaveAttribute('label', 'Automatic translation');
  expect(await page.locator(`${select} option`).allTextContents()).toEqual(['English', 'Suomi', 'Français']);
  await page.click('#auto-offer');
  await expect(page.locator('#auto-note')).toHaveText('Automaattinen käännös: siinä voi olla virheitä.');
  await expect(page.locator('html')).toHaveAttribute('lang', 'fi');
  await expect(page.locator('#text-cue-overlay')).toHaveText('FI LOOK pitkä käännös');
  await expect(page.locator('#artwork-title')).toHaveText('The Vase'); // names stay as they are
  await page.click('#toggle-display');
  await expect(page.locator('#transcript-content')).toContainText('FI one two pitkä käännös FI three four');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.selectOption(select, 'en');
  await expect(page.locator('#auto-bar')).toBeHidden();
  await expect(page.locator('#transcript-content')).toContainText('one two three four');
});

test('with a voice the device reads it at its own pace; without one the original goes on', async ({ page }) => {
  await open(page, guide());
  const make = (voice: boolean) => page.evaluate(async ([project, voice]: any) => {
    const m: any = await import('/player.js' as any);
    const { L } = await m.automaticLanguage({ ...project, description: 'About it.' }, 'en', 'fi', voice, async (texts: string[]) => texts.map((t) => (t ? `${t} and a good many more words than that` : '')));
    return L;
  }, [guide(), voice] as const);
  const read = await make(true), [a, b] = read.timing.clips;
  expect(a.end).toBeGreaterThan(2);
  expect(b.start - a.end).toBeCloseTo(2, 1); // the pause stays
  expect(read.audioTracks[0].src).toMatch(/^silence:/);
  expect(read.audioTracks.slice(1).map((t: any) => [t.clip, t.lang, t.start])).toEqual([[a.id, 'fi', a.start], [b.id, 'fi', b.start]]);
  const heard = await make(false);
  expect(heard.timing.clips.map((c: any) => [c.start, c.end])).toEqual([[0, 2], [4, 6]]);
  expect(heard.audioTracks.slice(1).map((t: any) => [t.lang, t.ttsText])).toEqual([['en', 'one two'], ['en', 'three four']]);
});

test('no offer to those who read the guide, and none where it is switched off or fails', async ({ page, context }) => {
  await open(page, guide(), { visitor: ['fr-FR', 'en-GB'] });
  await expect(page.locator(`${select} optgroup`)).toHaveCount(1);
  await expect(page.locator('#auto-bar')).toBeHidden();
  const off = await context.newPage();
  await open(off, guide({ automatic: false }));
  await expect(off.locator('#artwork-title')).toHaveText('The Vase');
  await off.waitForTimeout(300);
  await expect(off.locator(select)).toBeHidden();
  const failing = await context.newPage();
  await open(failing, guide(), { fail: true });
  await failing.click('#auto-offer');
  await expect(failing.locator('#auto-note')).toHaveText('Kääntäminen ei onnistunut.');
  await expect(failing.locator(select)).toHaveValue('en');
});

test('the author can switch it off', async ({ page }) => {
  await page.goto('/editor.html');
  await page.fill('#simple-text', 'One part.');
  await page.click('#simple-add');
  await page.click('#publish');
  await expect(page.locator('#publish-auto')).toBeChecked();
  await page.locator('#publish-auto').uncheck();
  const kept = () => page.evaluate(() => JSON.parse(localStorage.getItem('emuse_audioguide_autosave')!).automatic);
  await expect.poll(kept).toBe(false);
  await page.reload();
  await page.click('#publish');
  await expect(page.locator('#publish-auto')).not.toBeChecked();
  await page.locator('#publish-auto').check();
  await expect.poll(kept).toBeUndefined();
});

test('in a tour the next stop goes on in the automatic language', async ({ page, context }) => {
  await page.goto('/tour.html');
  const html = await page.evaluate(async (project) => {
    const { guidePage }: any = await import('/page.js' as any), { stopPage }: any = await import('/tour.js' as any);
    const { html } = await guidePage(project, () => false, async () => ({ data: {}, failed: [] }));
    return stopPage(html, { title: 'T', stops: [{ slug: 'a', main: 'en', titles: { en: 'A' } }, { slug: 'b', main: 'en', titles: { en: 'B' } }] }, 0);
  }, guide());
  const visitor = await context.newPage();
  await visitor.route('**/t/*/index.html', (r) => r.fulfill({ body: html, contentType: 'text/html' }));
  await open(visitor, guide());
  await visitor.goto('/t/a/index.html');
  await visitor.click('#auto-offer');
  await expect(visitor.locator('html')).toHaveAttribute('lang', 'fi');
  await visitor.waitForTimeout(200);
  await visitor.goto('/t/b/index.html');
  await expect(visitor.locator('html')).toHaveAttribute('lang', 'fi');
  await expect(visitor.locator('#auto-note')).toContainText('Automaattinen');
});
