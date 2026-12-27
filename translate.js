// The languages of a guide: which texts there are, what changed since they were translated, and adding translations made elsewhere.
import { clipText, clipsFromTiming, makeClip, pushes, setClipEnd, setClipText, shiftClip, speechSeconds, timingFromClips } from "./narration.js?v=e651e604";
import { TIME_KEYS, isSilence, mapTime, sentencesOf, timesIn } from "./player.js?v=ec3f8796";
import { t } from "./i18n.js?v=84d87caf";
import { LANGUAGE_NAMES } from "./shelf.js?v=49e34119";

const copy = (v) => JSON.parse(JSON.stringify(v));
const round = (v) => Math.round(v * 100) / 100;

// Every text of a language version that gets translated.
export function textsOf(L) {
  return [
    { kind: "title", what: t("Title"), text: L.title }, { kind: "artist", what: t("Artist / Author"), text: L.artist }, { kind: "description", what: t("Description"), text: L.description },
    ...(L.textCues || []).map((c) => ({ kind: "cue", id: c.id, what: t("Text on screen"), start: c.start, text: c.text })),
    ...(L.audioTracks || []).filter((a) => a.type === "tts" && !a.clip).map((a) => ({ kind: "track", id: a.id, what: t("Voice synth"), start: a.start, text: a.ttsText })),
    ...clipsFromTiming(L.timing).sort((a, b) => a.start - b.start).map((c, i) => ({ kind: "clip", id: c.id, what: t("Part {0}", i + 1), start: c.start, end: c.end, text: clipText(c) })),
  ].filter((item) => (item.text || "").trim());
}

// A translation remembers the text each part was made from (`source`), so what changed in the original since can be found.
export function changesBetween(L, original) {
  if (!original || !L || !L.source) return [];
  const now = textsOf(original), mine = textsOf(L), out = [];
  const own = (rec) => mine.find((m) => m.kind === rec.kind && m.id === rec.id);
  now.forEach((item) => {
    const rec = L.source.find((x) => x.kind === item.kind && x.of === item.id);
    if (rec && rec.text === item.text) return;
    if (rec && rec.id && !own(rec)) return; // taken out of this translation on purpose
    out.push({ ...item, change: rec ? "changed" : "new", target: rec?.id, before: rec?.text, current: rec ? own(rec)?.text : undefined });
  });
  L.source.filter((rec) => rec.id && own(rec) && !now.some((i) => i.kind === rec.kind && i.id === rec.of))
    .forEach((rec) => out.push({ kind: rec.kind, id: rec.of, target: rec.id, what: t("Removed"), change: "removed", text: rec.text, current: own(rec).text }));
  return out;
}

// Give a picture or keyframe its times in another language, remembering the ones it was set at.
export function moveTimes(item, code, before, languages) {
  const home = item.home || { lang: before, ...Object.fromEntries(TIME_KEYS.filter((k) => typeof item[k] === "number").map((k) => [k, item[k]])) };
  Object.assign(item, timesIn({ ...item, home }, code, before, languages));
  if (home.lang === code) delete item.home; else item.home = home;
  return item;
}
export function originalLanguage(languages, code) {
  for (let hops = 0; hops < 30 && languages[code]?.from && languages[languages[code].from]; hops++) code = languages[code].from;
  return code;
}
// A guide with its original language open, whichever one was.
export function inOriginal(p) {
  const from = p.languages && p.languages[p.metadata.language] ? p.metadata.language : null, to = from && originalLanguage(p.languages, from);
  if (!from || to === from) return p;
  const L = p.languages[to], moved = (items) => copy(items).map((item) => moveTimes(item, to, from, p.languages));
  return {
    ...p,
    metadata: { title: L.title || "", artist: L.artist || "", language: to, description: L.description || "" },
    audioTracks: L.audioTracks?.length ? L.audioTracks : p.audioTracks,
    textCues: L.textCues || p.textCues,
    timing: L.timing || (L.audioTracks?.length && L.audioTracks[0].src !== p.audioTracks[0]?.src ? null : p.timing),
    mediaCues: moved(p.mediaCues),
    annotations: p.annotations.map((a) => ({ ...a, keyframes: moved(a.keyframes).sort((x, y) => x.time - y.time) })),
  };
}

// The original of a guide as it was saved, and its translations: { from, original, others: { it: { L, changes } } }.
// A language that was not made from the original has texts of its own: `L` without `changes`.
export function versionsOf(project) {
  const p = inOriginal(project), from = p.metadata.language;
  const original = { ...p.languages?.[from], title: p.metadata.title, artist: p.metadata.artist, description: p.metadata.description, textCues: p.textCues, audioTracks: p.audioTracks, timing: p.timing };
  const others = Object.fromEntries(Object.entries(p.languages || {}).filter(([code]) => code !== from)
    .map(([code, L]) => [code, { L, changes: L.from === from && L.source ? changesBetween(L, original) : null }]));
  return { from, original, others };
}

// Put translations into a guide. `items`: [{ kind, id, text, to }], where `text` is the original that was translated.
// Gives { project, done, silent }: how many texts were new or different, and how many recorded voices now say something else.
export function addTranslations(saved, code, items) {
  const project = copy(inOriginal(saved)), { from, original, others } = versionsOf(project);
  const nothing = { project: saved, done: 0, old: 0 };
  if (code === from || (others[code] && !others[code].changes)) return nothing;
  const known = textsOf(original), same = (x, y) => x.kind === y.kind && x.id === y.id, was = others[code]?.L;
  items = items.filter((i) => i.to.trim() && known.some((k) => same(k, i)));
  if (!was && known.some((k) => k.kind === "clip") && !items.some((i) => i.kind === "clip")) return nothing; // a title alone is not a version
  if (!items.length) return nothing;

  const main = original.audioTracks[0], firsts = clipsFromTiming(original.timing).sort((a, b) => a.start - b.start);
  const L = was || {
    label: LANGUAGE_NAMES[code] || code.toUpperCase(), from, source: [], title: "", artist: "", description: "", textCues: [],
    audioTracks: [{ ...copy(main), src: isSilence(main.src) || !firsts.length ? main.src : "silence:10" }, ...copy(original.audioTracks.slice(1).filter((t) => !t.clip && t.type !== "tts")).map((t) => ({ ...t, id: `${t.id}-${code}` }))],
  };
  let clips = clipsFromTiming(L.timing), done = 0, old = 0;
  const spans = () => clips.map((c) => ({ key: c.id, start: c.start, end: c.end }));
  const trackOf = (clip) => L.audioTracks.find((t) => t.clip === clip.id);
  const shift = (clip, by) => { shiftClip(clip, by); const t = trackOf(clip); if (t) t.start = round(t.start + by); };
  const spoken = !isSilence(main.src) || original.audioTracks.some((t) => t.clip);
  const say = (clip) => { if (spoken) L.audioTracks.push({ id: `voice-${clip.id}`, clip: clip.id, type: "tts", name: "Narration", ttsText: clipText(clip), voiceURI: "", rate: 1, src: "", start: clip.start, trimStart: 0, duration: round(clip.end - clip.start), volume: main.volume ?? 1 }); };
  const along = (before, after, list, keys) => list.forEach((x) => keys.forEach((k) => { if (typeof x[k] === "number") x[k] = round(mapTime(x[k], before, after)); }));

  let before = spans();
  if (!was) { // the parts one after the other, each as long as its text, with the pauses of the original
    let end = 0, last = 0;
    for (const c of firsts) {
      const item = items.find((i) => i.kind === "clip" && i.id === c.id);
      if (!item) continue;
      const clip = makeClip(item.to, end + Math.max(0, c.start - last));
      clips.push(clip); say(clip);
      L.source.push({ kind: "clip", of: c.id, id: clip.id, text: item.text });
      [end, last] = [clip.end, c.end];
      done++;
    }
    const there = firsts.map((c) => ({ key: c.id, start: c.start, end: c.end })), here = L.source.map((rec) => { const c = clips.find((x) => x.id === rec.id); return { key: rec.of, start: c.start, end: c.end }; });
    along(there, here, L.audioTracks.slice(1).filter((t) => !t.clip), ["start"]);
    before = spans();
  }
  L.timing = timingFromClips(clips) || undefined;
  const languages = () => ({ ...project.languages, [from]: original, [code]: { ...L, timing: timingFromClips(clips) } });
  for (const item of items) {
    const rec = L.source.find((x) => x.kind === item.kind && x.of === item.id);
    if (!was && item.kind === "clip") continue;
    const field = { cue: "text", track: "ttsText" }[item.kind], list = item.kind === "cue" ? L.textCues : L.audioTracks;
    let id = rec?.id;
    if (item.kind === "clip") {
      let clip = clips.find((c) => c.id === id);
      if (rec && !clip) continue; // taken out of this translation on purpose
      if (clip && clipText(clip) === clipText(makeClip(item.to, 0))) continue;
      if (!clip) {
        const all = languages();
        clip = makeClip(item.to, Math.max(0, mapTime(known.find((k) => same(k, item)).start, sentencesOf(all, from), sentencesOf(all, code))));
        clips.push(clip);
        pushes(clips, clip).forEach((m) => shift(m.clip, m.by));
        say(clip);
      } else {
        const t = trackOf(clip), said = clipText(clip);
        setClipText(clip, item.to);
        if (!t || t.type === "tts") {
          const by = speechSeconds(clipText(clip)) / (t?.rate || 1) - (clip.end - clip.start), later = clips.filter((c) => c.start > clip.start);
          setClipEnd(clip, clip.end + by);
          later.forEach((c) => shift(c, by));
          if (t) Object.assign(t, { ttsText: clipText(clip), duration: round(clip.end - clip.start) });
        } else { Object.assign(t, { spoken: t.spoken || said, stale: true }); old++; } // still says what it said
      }
      id = clip.id;
    } else if (field) {
      let own = list.find((x) => x.id === id);
      if (rec && !own) continue;
      if (own && own[field] === item.to) continue;
      if (!own) {
        own = { ...copy((item.kind === "cue" ? original.textCues : original.audioTracks).find((x) => x.id === item.id)), id: `${item.id}-${code}` };
        if (item.kind === "track") Object.assign(own, { lang: code, voiceURI: "" });
        const all = languages();
        along(sentencesOf(all, from), sentencesOf(all, code), [own], item.kind === "cue" ? ["start", "end"] : ["start"]);
        list.push(own);
      }
      own[field] = item.to;
      id = own.id;
    } else {
      if (rec && L[item.kind] === item.to) continue;
      L[item.kind] = item.to;
    }
    L.source = [...L.source.filter((x) => x !== rec), { kind: item.kind, of: item.id, id, text: item.text }];
    done++;
  }
  if (!done) return nothing;

  const after = spans();
  if (was) along(before, after, [...L.textCues, ...L.audioTracks.slice(1).filter((t) => !t.clip)], ["start", "end"]);
  // Pictures and effects that were placed in this language go with its sentences.
  const shared = [...project.mediaCues, ...project.annotations.flatMap((a) => a.keyframes)];
  shared.forEach((x) => { if (x.home?.lang === code) along(before, after, [x.home], TIME_KEYS); });
  L.timing = timingFromClips(clips) || undefined;
  if (isSilence(L.audioTracks[0].src)) L.audioTracks[0].src = `silence:${Math.max(10, Math.ceil(Math.max(0, ...clips.map((c) => c.end), ...L.textCues.map((c) => c.end || 0), ...L.audioTracks.slice(1).map((t) => (t.start || 0) + (t.duration || 0))) + 1))}`;
  project.languages = { ...(project.languages || { [from]: { label: LANGUAGE_NAMES[from] || from.toUpperCase(), ...copy(original) } }), [code]: L };
  shared.forEach((x) => { if (x.home?.lang === code) Object.assign(x, timesIn(x, from, from, project.languages)); });
  return { project, done, old };
}

// The texts of several guides as a table for a translator, one column for each language. `works`: [{ title, project }]
// A cell is "todo", "changed" (the original is different now), "done", or "none" when there is nothing to translate.
export function translationTable(works, codes) {
  const all = works.map(({ title, project }) => ({ title, id: project.id, ...versionsOf(project) })), from = new Set(all.map((w) => w.from));
  const head = [t("Work"), t("Text"), from.size === 1 ? t("Original: {0}", LANGUAGE_NAMES[[...from][0]] || [...from][0]) : t("Original"), ...codes.map((c) => `${LANGUAGE_NAMES[c] || c} (${c})`), "Key"];
  const rows = all.flatMap(({ title, id, from, original, others }) => textsOf(original).map((item) => {
    const cells = codes.map((code) => {
      const v = others[code];
      if (code === from || (v && !v.changes)) return { text: "", state: "none" };
      const change = v?.changes.find((c) => c.change !== "removed" && c.kind === item.kind && c.id === item.id), rec = v?.L.source.find((s) => s.kind === item.kind && s.of === item.id);
      if (!v || change) return { text: change?.current || "", state: change?.current ? "changed" : "todo" };
      const own = textsOf(v.L).find((t) => t.kind === item.kind && t.id === rec?.id);
      return own ? { text: own.text, state: "done" } : { text: "", state: "none" };
    });
    return [{ text: title }, { text: item.what }, { text: item.text }, ...cells, { text: [id, item.kind, item.id || ""].join("|") }];
  }));
  return { head, rows };
}

// What a table that came back says: { id of the guide: { language: items } }. Null if it is not one of these tables.
export function readTranslations(cells) {
  const key = /^([^|]+)\|(title|artist|description|cue|track|clip)\|(.*)$/, at = Math.max(-1, ...cells.map((row) => row.findIndex((c) => key.test(c || ""))));
  const head = cells.find((row) => row.some((c) => /\([a-z]{2,3}(-\w+)?\)\s*$/i.test(c || "")));
  if (at < 0 || !head) return null;
  const codes = head.map((c) => (c || "").match(/\(([a-z]{2,3}(-\w+)?)\)\s*$/i)?.[1].toLowerCase()), first = head.findIndex((c) => /^original/i.test(c || "")), out = {};
  for (const row of cells) {
    const [, guide, kind, id] = (row[at] || "").match(key) || [];
    if (!guide) continue;
    codes.forEach((code, i) => {
      const to = (row[i] || "").replace(/\s+/g, " ").trim();
      if (code && to) ((out[guide] ||= {})[code] ||= []).push({ kind, id: id || undefined, text: first < 0 ? null : row[first] || "", to });
    });
  }
  return out;
}
// The original as it is now, where the table has the same words: spreadsheets change line breaks and spaces.
export function matchOriginals(project, items) {
  const now = textsOf(versionsOf(project).original), flat = (t) => (t || "").replace(/\s+/g, " ").trim();
  return items.map((i) => { const is = now.find((n) => n.kind === i.kind && n.id === i.id); return is && (i.text === null || flat(is.text) === flat(i.text)) ? { ...i, text: is.text } : i; });
}
