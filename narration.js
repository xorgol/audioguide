// Narration clips: pieces of written narration placed on the timeline.
// A clip is { id, start, end, words: [{ word, start, end }] }, all in timeline seconds.
// What is heard during a clip lives in the audio track whose `clip` is the clip's id.
// Projects store the words as the usual `timing.words` plus `timing.clips` to group them.

const round = (v) => Math.round(v * 100) / 100;
const PUSH_GAP = 0.15; // pause left after a clip that pushes the next one along

let count = 0;
export const newClipId = () => `clip-${Date.now().toString(36)}-${(++count).toString(36)}`;

// Punctuation set apart by a space (French) stays with the word before it.
export const wordsOf = (text) => text.replace(/[ \t]+([!?:;»…]+)(?=\s|$)/g, '\u00a0$1').split(/[ \t\r\n]+/).filter(Boolean);
export const clipText = (clip) => clip.words.map((w) => w.word).join(' ');

// Rough time a speech voice needs, a little on the long side (voices say 15 to 18 characters a second).
export const speechSeconds = (text) => round(Math.max(1.2, text.length / 16 + 0.5));

// Spread words over a stretch of time, longer words getting more of it.
function spread(tokens, start, end) {
  const size = (w) => w.length + 2;
  const total = tokens.reduce((n, w) => n + size(w), 0) || 1;
  let at = 0;
  return tokens.map((word) => {
    const from = start + (end - start) * (at / total);
    at += size(word);
    return { word, start: round(from), end: round(start + (end - start) * (at / total)) };
  });
}

export const makeClip = (text, start, seconds = speechSeconds(text)) => ({
  id: newClipId(), start: round(start), end: round(start + seconds), words: spread(wordsOf(text), start, start + seconds),
});

const fromWords = (words) => ({ id: newClipId(), start: words[0].start, end: words[words.length - 1].end, words });

// One clip per sentence; a long pause also starts a new one.
function sentences(words) {
  const clips = [];
  let part = [];
  words.forEach((w, i) => {
    part.push(w);
    const next = words[i + 1];
    const pause = next ? next.start - w.end : Infinity;
    if (pause > 1 || part.length >= 40 || (part.length > 2 && /[.!?…]["”»')\u00a0]*$/.test(w.word))) {
      clips.push(fromWords(part));
      part = [];
    }
  });
  return clips;
}

export function clipsFromTiming(timing) {
  const words = ((timing && Array.isArray(timing.words) && timing.words) || []).map((w) => ({ ...w }));
  const saved = timing && Array.isArray(timing.clips) ? timing.clips : null;
  if (saved && saved.reduce((n, c) => n + c.count, 0) === words.length) {
    let at = 0;
    return saved.map(({ id, part, start, end, count: n }) => ({ id, ...(part && { part }), start, end, words: words.slice(at, (at += n)) }));
  }
  return sentences(words);
}

export function timingFromClips(clips) {
  if (clips.length === 0) return null;
  const sorted = [...clips].sort((a, b) => a.start - b.start);
  return {
    words: sorted.flatMap((c) => c.words),
    clips: sorted.map((c) => ({ id: c.id, ...(c.part && { part: c.part }), start: c.start, end: c.end, count: c.words.length })),
  };
}

export function shiftClip(clip, by) {
  clip.start = round(clip.start + by);
  clip.end = round(clip.end + by);
  clip.words.forEach((w) => { w.start = round(w.start + by); w.end = round(w.end + by); });
}

export function setClipEnd(clip, end) {
  const scale = (end - clip.start) / Math.max(0.01, clip.end - clip.start);
  clip.words.forEach((w) => {
    w.start = round(clip.start + (w.start - clip.start) * scale);
    w.end = round(clip.start + (w.end - clip.start) * scale);
  });
  clip.end = round(end);
}

// Replace the text, keeping the timing of the words that did not change.
export function setClipText(clip, text) {
  const next = wordsOf(text), old = clip.words;
  if (next.length === old.length) { old.forEach((w, i) => { w.word = next[i]; }); return; }
  let head = 0, tail = 0;
  while (head < Math.min(next.length, old.length) && next[head] === old[head].word) head++;
  while (tail < Math.min(next.length, old.length) - head && next[next.length - 1 - tail] === old[old.length - 1 - tail].word) tail++;
  const after = tail ? old.slice(-tail) : [];
  let from = head ? old[head - 1].end : clip.start;
  let to = tail ? after[0].start : clip.end;
  if (to - from < 0.1 * (next.length - head - tail)) { // no room between the words around it
    clip.words = spread(next, clip.start, clip.end);
    return;
  }
  clip.words = [...old.slice(0, head), ...spread(next.slice(head, next.length - tail), from, to), ...after];
}

// Clips never overlap: which ones have to move along, and by how much. Nothing is changed here.
export function pushes(clips, moved) {
  const order = [...clips].sort((a, b) => a.start - b.start || (b === moved) - (a === moved));
  const out = [];
  let free = 0;
  order.forEach((clip) => {
    const by = clip.start < free - 0.001 ? round(free + PUSH_GAP - clip.start) : 0;
    if (by) out.push({ clip, by });
    free = clip.end + by;
  });
  return out;
}

// Cut a clip in two at a time. Returns the new second half and where the cut falls, or null.
export const splitClip = (clip, time) => splitClipAt(clip, clip.words.findIndex((w) => (w.start + w.end) / 2 >= time));

// The same before a word, given by its number.
export function splitClipAt(clip, k) {
  if (k < 1 || k >= clip.words.length) return null;
  const cut = round((clip.words[k - 1].end + clip.words[k].start) / 2);
  const second = { id: newClipId(), part: clip.part || clip.id, start: clip.words[k].start, end: clip.end, words: clip.words.slice(k) };
  clip.words = clip.words.slice(0, k);
  clip.end = clip.words[k - 1].end;
  return { second, cut };
}
