// A series of works: reading a list of them, making a draft guide of each, and seeing how far each one is.
import { LANGUAGE_NAMES, newGuideId } from "./shelf.js?v=49e34119";
import { t, tn } from "./i18n.js?v=84d87caf";
import { versionsOf } from "./translate.js?v=e38291c0";

const COLUMNS = {
  title: /^(title|name|work|artwork|titolo|opera|titre|titel|título)$/, artist: /^(artist|author|maker|artista|autore|artiste|künstler|autor)$/,
  picture: /^(picture|image|photo|link|url|file|image ?url|picture ?link|immagine|foto|bild|imagen)$/, credit: /^(credits?|photo ?credit|crediti|crédits?|créditos?|bildnachweis)$/,
  about: /^(about|description|notes?|descrizione|note|beschreibung|descripción)$/, date: /^(date|year|data|anno|datum|jahr|année|fecha)$/,
  material: /^(material|medium|technique|materiale|tecnica|technik|matériau)$/, place: /^(room|place|location|museum|sala|luogo|museo|raum|salle)$/,
};
const LINK = /https?:\/\/\S+/i;

// The cells of a table pasted from a spreadsheet, or of a CSV file. A cell in quotes may hold the separator and line breaks.
export function cellsOf(text, separator) {
  const rows = [[""]];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i], row = rows[rows.length - 1];
    if (quoted) { if (c !== '"') row[row.length - 1] += c; else if (text[i + 1] === '"') { row[row.length - 1] += '"'; i++; } else quoted = false; }
    else if (c === '"' && !row[row.length - 1].trim()) { quoted = true; row[row.length - 1] = ""; }
    else if (c === separator) row.push("");
    else if (c === "\n") rows.push([""]);
    else if (c !== "\r") row[row.length - 1] += c;
  }
  return rows.map((row) => row.map((cell) => cell.trim())).filter((row) => row.some(Boolean));
}

// A list with one work on each line: a link, a title, both, or a table whose first row names its columns.
// Gives { works: [{ title, artist, picture, credit, about }], ignored: names of columns that are not known }.
export function parseWorks(text) {
  const first = text.trim().split("\n")[0] || "";
  const separator = ["\t", ";", ","].find((s) => cellsOf(first, s)[0]?.filter((cell) => columnOf(cell)).length > 1);
  if (separator) {
    const [names, ...rows] = cellsOf(text.trim(), separator), columns = names.map(columnOf);
    const works = rows.map((row) => {
      const cell = (name) => columns.map((c, i) => (c === name ? row[i] : "")).filter(Boolean).join(", ");
      return { title: cell("title"), artist: cell("artist"), picture: cell("picture"), credit: cell("credit"), about: [["date", "material", "place"].map(cell).filter(Boolean).join(". "), cell("about")].filter(Boolean).join("\n") };
    });
    return { works: works.filter((w) => w.title || w.picture), ignored: names.filter((name, i) => name && !columns[i]) };
  }
  const works = text.split("\n").map((line) => {
    const picture = line.match(LINK)?.[0] || "", cells = line.replace(picture, "").split("\t").map((c) => c.replace(/^[\s,;:|–-]+|[\s,;:|–-]+$/g, "")).filter(Boolean);
    return { title: cells[0] || "", artist: cells[1] || "", picture, credit: "", about: cells.slice(2).join(". ") };
  });
  return { works: works.filter((w) => w.title || w.picture), ignored: [] };
}
function columnOf(name) {
  const plain = name.trim().toLowerCase();
  return Object.keys(COLUMNS).find((key) => COLUMNS[key].test(plain));
}

// The name of a file or link as a title: "Votive_relief.jpg" is "Votive relief".
export function titleFrom(name) {
  let last = name.split(/[?#](?!.*\/)/)[0].split(/[\\/]/).pop() || "";
  try { last = decodeURIComponent(last); } catch { /* as it is */ }
  return last.replace(/^[^:]{1,12}:/, "").replace(/\.\w{2,5}$/, "").replace(/_/g, " ").trim().replace(/^(DSC[FN]?|IMG|P)[ -]?\d{3,}[ -]*(?=\p{L}{3})/u, ""); // the number a camera gave it says nothing
}

// An empty guide for one work, as the editor saves it.
export function draftOf({ title, artist, about, picture, credit, creditUrl }, language) {
  const src = "silence:10";
  return {
    version: 1, id: newGuideId(), metadata: { title, artist: artist || "", language, description: about || "" },
    audioTracks: [{ id: "track-1", name: "Main Narration", src, start: 0, trimStart: 0, duration: 0, volume: 1 }],
    mediaCues: picture ? [{ id: `cue-${Date.now()}`, type: "image", label: title, src: picture, muted: true, autoRotate: true, start: 0, end: 15, ...(credit && { credit }), ...(creditUrl && { creditUrl }) }] : [],
    textCues: [], timing: null, languages: null, annotations: [],
  };
}

// How far a guide is: what there is and what is missing, in the order it is made.
export function progressOf(saved) {
  const { original, others } = versionsOf(saved), project = { ...saved, timing: original.timing, audioTracks: original.audioTracks };
  const wrong = [original, ...Object.values(others).map((o) => o.L)].reduce((n, L) => n + oldVoices(L), 0);
  const parts = project.timing?.clips || [], tracks = project.audioTracks || [], recorded = tracks[0]?.src && !/^silence:/.test(tracks[0].src);
  const silent = recorded ? 0 : parts.filter((c) => !tracks.some((t) => t.clip === c.id && (t.type === "tts" || t.src))).length;
  const pictures = (project.mediaCues || []).filter((m) => m.src), unnamed = pictures.filter((m) => /^https?:/i.test(m.src) && !m.credit).length;
  const pointed = (project.annotations || []).some((a) => (a.keyframes || []).some((k) => k.zoom > 1.01 || (k.type && k.type !== "none")));
  const seconds = Math.round(Math.max(0, ...parts.map((c) => c.end)));
  return {
    seconds,
    steps: [
      { done: pictures.length > 0, text: pictures.length ? t("Picture") : t("No picture") },
      ...(unnamed ? [{ done: false, text: t("No photo credit") }] : []),
      { done: parts.length > 0, text: parts.length ? t("Text, {0}", clock(seconds)) : t("No text") },
      ...(parts.length ? [
        { done: pointed, text: pointed ? t("Points at details") : t("Points at nothing") },
        { done: !silent, text: silent ? tn(silent, "{0} part without a voice", "{0} parts without a voice") : t("Voice") },
      ] : []),
      ...(wrong ? [{ done: false, text: tn(wrong, "{0} voice says the old text", "{0} voices say the old text") }] : []),
      ...Object.entries(others).map(([code, { L, changes }]) => ({ done: !changes?.length, text: `${L.label || LANGUAGE_NAMES[code] || code}${changes?.length ? `: ${t("{0} to update", changes.length)}` : ""}` })),
    ],
  };
}
// Recordings that do not say what is written now.
function oldVoices(L) {
  let at = 0;
  return (L.timing?.clips || []).filter((c) => {
    const text = (L.timing.words || []).slice(at, (at += c.count)).map((w) => w.word).join(" "), track = (L.audioTracks || []).find((t) => t.clip === c.id);
    return track && track.type !== "tts" && track.spoken && track.spoken !== text;
  }).length;
}
export const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds) % 60).padStart(2, "0")}`;

// The same content in the same order, without what is empty: opening a guide writes it a little differently.
const inOrder = (v) => (Array.isArray(v) ? v.map(inOrder) : v && typeof v === "object"
  ? Object.keys(v).sort().filter((k) => v[k] !== "" && v[k] != null && !(Array.isArray(v[k]) && !v[k].length)).map((k) => [k, inOrder(v[k])]) : v);
// A short stamp of what a guide says and shows, whichever of its languages is open in the editor.
export function stampOf({ metadata, audioTracks, mediaCues, textCues, timing, languages, annotations, automatic }) {
  const still = ({ time, start, end, home, ...rest }) => rest;
  const what = languages
    ? [languages, (mediaCues || []).map(still), (annotations || []).map((a) => (a.keyframes || []).map(still))]
    : [metadata, audioTracks, mediaCues, textCues, timing, annotations];
  if (automatic === false) what.push(false);
  let a = 5381, b = 52711;
  for (const c of JSON.stringify(inOrder(what))) { const n = c.codePointAt(0); a = (a * 33) ^ n; b = (b * 33) ^ (n * 7); }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}
