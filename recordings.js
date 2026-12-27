// Recordings made elsewhere, for example in a studio: the script to read from, and finding out which file belongs to which part.

import { t, tn, uiLanguage } from "./i18n.js?v=84d87caf";

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const inOrderOfName = (a, b) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });

export const partNumber = (n) => String(n).padStart(2, '0');
// The name a recording should have: 03, or it-03 in a guide in several languages.
export const recordingName = (n, lang, several) => (several ? `${lang}-` : '') + partNumber(n);

// A page to print or send. `languages`: [{ code, name, parts: [{ text, seconds }] }]
export function scriptPage(title, languages) {
  const several = languages.length > 1, time = (s) => (s < 60 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`);
  const first = recordingName(1, languages[0].code, several);
  return `<!DOCTYPE html>
<html lang="${uiLanguage}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${t("{0}: recording script", escapeHtml(title))}</title>
<style>body{font:16px/1.5 Georgia,serif;max-width:800px;margin:32px auto;padding:0 20px;color:#111}h1{font-size:1.6rem;margin:0 0 8px}h2{margin:36px 0 4px;font-size:1.25rem}.how{font:0.9rem/1.5 system-ui,sans-serif;background:#f4f1ee;padding:12px 16px 12px 34px;border-radius:8px}table{width:100%;border-collapse:collapse}td{border-top:1px solid #bbb;padding:14px 8px;vertical-align:top}td:first-child{width:7.5rem;font:bold 1rem/1.6 ui-monospace,monospace;white-space:nowrap}small{display:block;font:0.8rem system-ui,sans-serif;color:#555}.text{font-size:1.15rem;line-height:1.7}tr{break-inside:avoid}@media print{body{margin:0;max-width:none}h2{break-before:page}h2:first-of-type{break-before:auto}}</style></head>
<body><h1>${escapeHtml(title)}</h1>
<ul class="how"><li>${t("Make one file for each part.")}</li><li>${t("Name each file as shown on the left, for example {0}. Words after it do no harm: {1}.", `<b>${first}.wav</b>`, `<b>${first} take 2.wav</b>`)}</li><li>${t("WAV, AIFF, MP3 or M4A. Silence at the start and end is removed later.")}</li><li>${t("The lengths are only a rough guide.")}</li></ul>
${languages.map(({ code, name, parts }) => `<h2>${escapeHtml(name)}</h2>
<small>${tn(parts.length, "{0} part, about {1}", "{0} parts, about {1}", time(parts.reduce((n, p) => n + p.seconds, 0)))}</small>
<table lang="${escapeHtml(code)}">${parts.map((p, i) => `<tr><td>${recordingName(i + 1, code, several)}<small>${t("about {0}", time(p.seconds))}</small></td><td class="text">${escapeHtml(p.text)}</td></tr>`).join('\n')}</table>`).join('\n')}
</body></html>`;
}

// Which part each file is for, from its name (folders included): [{ lang, n }], with n null when it does not say.
// `languages`: [{ code, name, count }]; `current` is the language of files that do not name one.
export function matchNames(paths, languages, current) {
  const languageOf = (word) => languages.find((l) => word === l.code.toLowerCase() || word === l.name.toLowerCase())?.code;
  const files = paths.map((path) => {
    const folders = path.toLowerCase().split('/'), base = folders.pop().replace(/\.[a-z0-9]{1,5}$/, '');
    const words = base.match(/\p{L}+|\d+/gu) || [];
    let lang = null, numbers = [];
    words.forEach((w, i) => {
      if (!/^\d/.test(w) || /^(take|t|v|ver|version|mix|rev)$/.test(words[i - 1] || '')) return;
      const near = languageOf(words[i - 1] || '') || languageOf(words[i + 1] || '');
      if (near && !lang) { lang = near; numbers = [+w]; } // it-03 or 03 it: no doubt
      else if (!lang) numbers.push(+w);
    });
    lang ||= languageOf(words[0] || '') || languageOf(words[words.length - 1] || '') || folders.flatMap((f) => f.match(/\p{L}+/gu) || []).map(languageOf).find(Boolean) || current;
    return { path, lang, numbers, n: null };
  });
  languages.forEach(({ code, count }) => {
    const own = files.filter((f) => f.lang === code), fits = (n) => n >= 1 && n <= count;
    // With several numbers in the names, the one that tells the files apart: "Garden 2024 session 1 - 03".
    const places = Math.max(0, ...own.map((f) => f.numbers.length));
    let best = 0, most = -1;
    for (let at = 0; at < places; at++) {
      const different = new Set(own.map((f) => f.numbers[at]).filter(fits)).size;
      if (different > most) { most = different; best = at; }
    }
    own.forEach((f) => { const n = f.numbers[best] ?? f.numbers[0]; f.n = fits(n) ? n : null; });
    if (own.length === count && own.every((f) => !f.numbers.length)) [...own].sort((a, b) => inOrderOfName(a.path, b.path)).forEach((f, i) => { f.n = i + 1; });
  });
  return files.map(({ lang, n }) => ({ lang, n }));
}

// Where the speech begins and ends in some sound, in seconds, with a little air around it. Null if there is only silence.
export function speechIn(data, rate) {
  const step = Math.max(1, Math.round(rate * 0.02)), loud = [];
  for (let i = 0; i < data.length; i += step) {
    let sum = 0;
    const end = Math.min(data.length, i + step);
    for (let j = i; j < end; j++) sum += data[j] * data[j];
    loud.push(Math.sqrt(sum / (end - i)));
  }
  const top = loud.reduce((a, b) => Math.max(a, b), 0);
  if (top < 0.001) return null;
  // A click is not speech: the sound has to last for three steps.
  const heard = (i) => [0, 1, 2].every((k) => loud[i + k] > top * 0.02);
  let first = 0, last = loud.length - 3;
  while (first < last && !heard(first)) first++;
  while (last > first && !heard(last)) last--;
  const start = Math.max(0, (first * step) / rate - 0.12), end = Math.min(data.length / rate, ((last + 3) * step) / rate + 0.25);
  return { start, end };
}

export { inOrderOfName };
