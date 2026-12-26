import { test, expect, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { execFileSync } from 'child_process';
import fs from 'fs';

test.use({ storageState: { cookies: [], origins: [] } });
const w = (text: string, start: number, end: number) => text.split(' ').map((word, i, all) => ({ word, start: start + (i * (end - start)) / all.length, end: start + ((i + 1) * (end - start)) / all.length }));
type Part = [id: string, text: string, start: number, end: number];
const timing = (parts: Part[]) => ({ words: parts.flatMap((p) => w(p[1], p[2], p[3])), clips: parts.map(([id, text, start, end]) => ({ id, start, end, count: text.split(' ').length })) });
const voice = ([clip, ttsText, start, end]: Part) => ({ id: `v-${clip}`, clip, type: 'tts', name: 'Narration', ttsText, voiceURI: '', rate: 1, src: '', start, trimStart: 0, duration: end - start, volume: 1 });
const ONE: Part[] = [['a', 'Look at the vase.', 0, 2], ['b', 'It is “blue” & old.', 3, 5]];
const kf = (time: number) => ({ time, x: 50, y: 50, zoom: 2, radius: 9, type: 'circle', effect: 'none', points: [] });
const guide = (id: string, title: string, parts = ONE) => ({
  version: 1, id, metadata: { title, artist: '', language: 'en', description: 'First line.\nSecond <line>.' },
  audioTracks: [{ id: 'm', name: 'Main', src: 'silence:12', start: 0, volume: 1 }, ...parts.map(voice), { id: 'bg', name: 'Music', src: 'park-ambience.mp3', start: 3, duration: 1, volume: 1 }],
  mediaCues: [{ id: 'p', type: 'image', label: 'Art', src: 'carmignano.png', start: 0, end: 15 }], textCues: [{ id: 't', text: 'Label', start: 3, end: 4 }],
  timing: timing(parts), languages: null, annotations: [{ name: 'L', keyframes: [kf(3), kf(5)] }],
});
// Puts guides in this browser and in the tour, as the editor would.
async function series(page: Page, guides: any[], from = '/tour.html') {
  await page.goto('/index.html');
  await page.evaluate(async (list) => {
    const { shelfRun } = await import('/shelf.js' as any), { stored } = await import('/tour.js' as any);
    for (const p of list) await shelfRun('readwrite', (s: any) => s.put({ id: p.id, snap: JSON.stringify(p), title: p.metadata.title, langs: ['en'], savedAt: 1 }));
    await stored.put('info', { title: 'Vases', about: '', address: '', scan: 'Scan', stops: list.map((p: any) => ({ draft: true, id: p.id, title: p.metadata.title, main: 'en', titles: { en: p.metadata.title }, labels: {}, slug: p.id, thumb: '', bytes: 0, online: 0 })) });
  }, guides);
  await page.goto(from);
  await page.waitForFunction(() => (window as any).ready);
}
const shelf = (page: Page, id: string) => page.evaluate(async (key) => { const { shelfRun } = await import('/shelf.js' as any); return JSON.parse((await shelfRun('readonly', (s: any) => s.get(key))).snap); }, id);
async function texts(page: Page, ...codes: string[]) {
  if (!(await page.locator('#translate').evaluate((d: any) => d.open))) await page.click('#translate summary');
  for (const code of codes) await page.check(`#tr-langs [value="${code}"]`);
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#tr-get')]);
  const path = test.info().outputPath(`${codes.join('-') || 'again'}-${Date.now()}.xlsx`);
  await file.saveAs(path);
  return { path, name: file.suggestedFilename(), cells: await readBack(page, fs.readFileSync(path)) };
}
const readBack = (page: Page, bytes: Buffer): Promise<string[][]> => page.evaluate(async (b64) => {
  const { readSheet } = await import('/sheet.js' as any);
  return readSheet(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]));
}, bytes.toString('base64'));
const csv = (cells: string[][], sep = ',') => cells.map((r) => r.map((c) => `"${(c || '').replace(/"/g, '""')}"`).join(sep)).join('\r\n');
const give = (page: Page, buffer: Buffer | string, name = 'texts.csv') => page.setInputFiles('#tr-file', { name, mimeType: 'text/csv', buffer: Buffer.from(buffer as any) });
const status = (page: Page) => page.locator('#status');

test('the texts of all the works go out in one spreadsheet and come back as a language of each', async ({ page }) => {
  page.on('dialog', (d) => { throw new Error('unexpected question: ' + d.message()); });
  await series(page, [guide('g-one', 'Blue vase'), guide('g-two', 'Red vase', [['c', 'This one is red.', 0, 2]])]);
  await page.click('#translate summary');
  await page.click('#tr-get');
  await expect(status(page)).toContainText('Choose at least one language');
  const { path, name, cells } = await texts(page, 'it', 'ja');
  expect(name).toBe('vases-texts.xlsx');
  await expect(status(page)).toContainText('2 works are in your downloads, with 18 to translate');
  expect(cells[0]).toEqual(['Work', 'Text', 'Original: English', 'Italiano (it)', '日本語 (ja)', 'Key']);
  expect(cells.map((r) => r[1])).toEqual(['Text', 'Title', 'Description', 'Text on screen', 'Part 1', 'Part 2', 'Title', 'Description', 'Text on screen', 'Part 1']);
  expect(cells[5].slice(0, 5)).toEqual(['Blue vase', 'Part 2', 'It is “blue” & old.', '', '']);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  // Real spreadsheet programs must be able to open it: all its files are well-formed.
  for (const part of execFileSync('unzip', ['-Z1', path]).toString().trim().split('\n')) {
    const xml = execFileSync('unzip', ['-p', path, part.replace(/[[\]]/g, '\\$&')]).toString();
    expect(await page.evaluate((x) => new DOMParser().parseFromString(x, 'text/xml').querySelector('parsererror')?.textContent, xml), part).toBeUndefined();
  }

  const it = cells.map((r, i) => (i ? [...r.slice(0, 3), `IT: ${r[2]} è più`, '', r[5]] : r));
  await give(page, '\uFEFF' + csv([it[0], ...it.slice(1).reverse()], ';')); // sorted differently, and with the separator of an Italian Excel
  await expect(status(page)).toContainText('9 texts were added or changed in 2 works (Italiano).');
  await expect(page.locator('#stops li[data-i]').first()).toContainText('✓ Italiano');
  const p = await shelf(page, 'g-one'), L = p.languages.it;
  expect(p.metadata.language).toBe('en');
  expect(L).toMatchObject({ label: 'Italiano', from: 'en', title: 'IT: Blue vase è più', description: 'IT: First line. Second <line>. è più' });
  expect(L.timing.words.map((x: any) => x.word).join(' ')).toBe('IT: Look at the vase. è più IT: It is “blue” & old. è più');
  const [first, second] = L.timing.clips;
  expect(second.start - first.end).toBeCloseTo(1); // the pause of the original
  expect(L.audioTracks.filter((t: any) => t.type === 'tts').map((t: any) => [t.clip, t.start])).toEqual([[first.id, first.start], [second.id, second.start]]);
  expect(L.audioTracks.find((t: any) => t.name === 'Music').start).toBeCloseTo(second.start);
  expect(L.textCues[0].start).toBeCloseTo(second.start);
  expect(Object.keys(p.languages)).toEqual(['en', 'it']);

  // The editor takes it as a translation of its own: up to date, and the effect goes with its sentence.
  await page.goto('/editor.html#stop=g-one');
  await expect(page.locator('#series-where')).toContainText('Work 1 of 2');
  await expect(page.locator('#lang-chips .badge')).toHaveCount(0);
  await page.click('#lang-chip-it');
  await expect(page.locator('#lang-note')).toContainText('up to date');
  await expect(page.locator('#simple-title')).toHaveValue('IT: Blue vase è più');
  await page.waitForTimeout(500);
  const open = await page.evaluate(() => JSON.parse(localStorage.getItem('emuse_audioguide_autosave')!));
  expect(open.metadata.language).toBe('it');
  expect(open.annotations[0].keyframes[0].time).toBeCloseTo(second.start);
});

test('a later file brings only what changed, whichever language was left open, and recordings are pointed out', async ({ page }) => {
  await series(page, [guide('g-one', 'Blue vase')]);
  const { cells } = await texts(page, 'fr');
  const fill = (rows: string[][], map: Record<string, string>) => rows.map((r, i) => (i ? [...r.slice(0, 3), map[r[1]] ?? r[3], ...r.slice(4)] : r));
  await give(page, csv(fill(cells, { Title: 'Vase bleu', 'Part 1': 'Regardez le vase.' }))); // not all of it yet
  await expect(status(page)).toContainText('2 texts were added');
  await expect(page.locator('#stops li[data-i]').first()).toContainText('Français: 3 to update');

  // The curator changes the original, and leaves the guide open in French; the French part was recorded.
  await page.evaluate(async () => {
    const { shelfRun } = await import('/shelf.js' as any), rec = await shelfRun('readonly', (s: any) => s.get('g-one')), p = JSON.parse(rec.snap);
    p.languages.en.timing.words[3].word = 'jar.'; p.timing.words[3].word = 'jar.';
    const track = p.languages.fr.audioTracks.find((t: any) => t.clip); track.type = undefined; track.src = 'demo.mp3';
    await shelfRun('readwrite', (s: any) => s.put({ ...rec, snap: JSON.stringify(p) }));
  });
  await page.goto('/editor.html#stop=g-one');
  await expect(page.locator('#series-where')).toContainText('Work 1 of 1');
  await page.click('#lang-chip-fr');
  await page.waitForTimeout(500);
  await page.click('#series-all');
  const next = await texts(page);
  const part = next.cells.find((r) => r[1] === 'Part 1')!;
  expect(part.slice(2, 4)).toEqual(['Look at the jar.', 'Regardez le vase.']);
  await give(page, csv(next.cells));
  await expect(status(page)).toContainText('Nothing new was found'); // the old translation is not taken for a new one
  await give(page, csv(fill(next.cells, { 'Part 1': 'Regardez le pot.', 'Part 2': 'Il est bleu et vieux.' })));
  await expect(status(page)).toContainText('2 texts were added or changed in one work (Français). One recorded voice still says the old text');
  await expect(page.locator('#stops li[data-i]').first()).toContainText('1 voice says the old text');
  await expect(page.locator('#stops li[data-i]').first()).toContainText('Français: 2 to update');
  const p = await shelf(page, 'g-one'), clips = p.languages.fr.timing.clips;
  expect(p.metadata.language).toBe('en');
  expect(p.languages.fr.timing.words.map((x: any) => x.word).join(' ')).toBe('Regardez le pot. Il est bleu et vieux.');
  expect(clips[1].start).toBeGreaterThanOrEqual(clips[0].end);

  await page.goBack(); // the editor that had the guide open shows the new texts and does not save over them
  await page.waitForFunction(() => document.querySelectorAll('.part').length > 0);
  await page.waitForTimeout(700);
  expect((await shelf(page, 'g-one')).languages.fr.timing.words.map((x: any) => x.word).join(' ')).toContain('Regardez le pot.');
  await page.click('#lang-chip-fr');
  await expect(page.locator('.p-text').first()).toHaveValue('Regardez le pot.');
  await expect(page.locator('.part').first()).toContainText('The voice still says the old text');
});

test('an editor open in another tab takes the translations in', async ({ page, context }) => {
  await series(page, [guide('g-one', 'Blue vase')]);
  const editor = await context.newPage();
  await editor.goto('/editor.html#stop=g-one');
  await expect(editor.locator('#series-where')).toContainText('Work 1 of 1');
  await editor.waitForTimeout(500);
  const { cells } = await texts(page, 'de');
  await give(page, csv(cells.map((r, i) => (i ? [...r.slice(0, 3), 'Hallo.', r[4]] : r))));
  await expect(status(page)).toContainText('texts were added');
  await expect(editor.locator('#lang-chip-de')).toBeVisible();
  await editor.fill('#simple-title', 'Vase!');
  await editor.waitForTimeout(500);
  expect(Object.keys((await shelf(page, 'g-one')).languages)).toEqual(['en', 'de']);
});

test('works changed by a translation are updated in the tour all at once', async ({ page, context }) => {
  test.setTimeout(60000);
  page.on('dialog', (d) => { throw new Error('unexpected question: ' + d.message()); });
  await series(page, [guide('g-one', 'Blue vase'), guide('g-two', 'Red vase'), guide('g-three', 'Unfinished')]);
  for (const id of ['g-one', 'g-two']) {
    await page.goto(`/editor.html#stop=${id}`);
    await expect(page.locator('#series-where')).toContainText('Vases');
    if (id === 'g-one') { await page.setInputFiles('#picture-file', 'carmignano.png'); await page.waitForTimeout(500); } // a file kept in this browser
    await page.click('#publish');
    await page.click('#publish-tour');
    await expect(status(page)).toContainText('is in the tour', { timeout: 15000 });
  }
  await expect(page.locator('#renew')).toBeHidden();
  const { cells } = await texts(page, 'it');
  await give(page, csv(cells.map((r, i) => (i ? [...r.slice(0, 3), `IT ${r[2]}`, r[4]] : r))));
  await expect(page.locator('#renew')).toHaveText('Update the 2 changed works in the tour');
  await page.click('#renew');
  await expect(status(page)).toHaveText('2 works were updated in the tour. ', { timeout: 20000 });
  await expect(page.locator('#renew')).toBeHidden();
  await expect(page.locator('#stops .where')).toHaveText(['In the tour', 'In the tour', 'Not in the tour yet']);
  await expect(page.locator('#stops .langs').first()).toHaveText('English, Italiano');
  await expect(page.locator('.slug').first()).toHaveValue('g-one'); // printed codes stay valid
  const html = await page.evaluate(async () => { const { stored } = await import('/tour.js' as any); return (await stored.get('guide:g-one')).text(); });
  const path = test.info().outputPath('one.html');
  fs.writeFileSync(path, html);
  const visitor = await context.newPage();
  await visitor.goto('file://' + path);
  await visitor.selectOption('#lang-select', 'it');
  await expect(visitor.locator('#artwork-title')).toHaveText('IT Blue vase');
  await expect.poll(() => visitor.evaluate(() => (document.querySelector('#artwork-image-bg') as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
});

test('files saved by other programs are read, and wrong ones are named', async ({ page }) => {
  await series(page, [guide('g-one', 'Blue vase')]);
  // Compressed, with shared words and a gap between cells, as Excel saves.
  const dir = test.info().outputPath('x');
  const files: Record<string, string> = {
    'xl/workbook.xml': '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="a" sheetId="7" r:id="rId9"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/other.xml"/><Relationship Id="rId9" Target="/xl/worksheets/sheet7.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>Español (es)</t></si><si><r><t>Mira </t></r><r><t xml:space="preserve">el jarrón.</t></r><rPh><t>NO</t></rPh></si><si><t>g-one|clip|a</t></si></sst>',
    'xl/worksheets/sheet7.xml': '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="B1" t="s"><v>0</v></c></row><row r="2"><c r="B2" t="s"><v>1</v></c><c r="AA2" t="s"><v>2</v></c></row></sheetData></worksheet>',
  };
  for (const [name, text] of Object.entries(files)) { fs.mkdirSync(`${dir}/${name.replace(/\/[^/]*$/, '')}`, { recursive: true }); fs.writeFileSync(`${dir}/${name}`, text); }
  execFileSync('zip', ['-r', '-q', 'a.xlsx', 'xl'], { cwd: dir });
  await page.setInputFiles('#tr-file', `${dir}/a.xlsx`);
  await expect(status(page)).toContainText('1 text was added');
  expect((await shelf(page, 'g-one')).languages.es.timing.words.map((x: any) => x.word).join(' ')).toBe('Mira el jarrón.');
  await give(page, Buffer.from('a;Fran\xe7ais (fr);k\nx;Voil\xe0 le vase.;g-one|clip|a', 'latin1')); // CSV from an older Excel
  await expect(status(page)).toContainText('Français');
  expect((await shelf(page, 'g-one')).languages.fr.timing.words[0].word).toBe('Voilà');

  await give(page, 'Work,Français (fr)\nVase,Oui', 'nokey.csv');
  await expect(status(page)).toContainText('“nokey.csv” was not used');
  await give(page, 'a,Français (fr),k\nx,Oui,g-other|title|', 'other.csv');
  await expect(status(page)).toContainText('One guide in the file is not in this browser');
  await give(page, Buffer.from('PK\x03\x04 not a zip at all, really'), 'bad.xlsx');
  await expect(status(page)).toContainText('“bad.xlsx” could not be read: it is damaged');
});
