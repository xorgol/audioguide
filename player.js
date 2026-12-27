// "silence:SECONDS" stands for a silent recording: the clock for guides without a main narration file.
const silences = new Map();
export const isSilence = (src) => /^silence:\d/.test(src || "");
export function resolveSource(src) {
  if (!isSilence(src)) return src;
  if (!silences.has(src)) {
    const rate = 8000, size = Math.ceil(Math.min(7200, Math.max(1, parseFloat(src.slice(8)))) * rate);
    const head = new DataView(new ArrayBuffer(44));
    const text = (at, s) => [...s].forEach((c, i) => head.setUint8(at + i, c.charCodeAt(0)));
    text(0, "RIFF"); head.setUint32(4, 36 + size, true); text(8, "WAVEfmt "); head.setUint32(16, 16, true);
    head.setUint16(20, 1, true); head.setUint16(22, 1, true); head.setUint32(24, rate, true); head.setUint32(28, rate, true);
    head.setUint16(32, 1, true); head.setUint16(34, 8, true); text(36, "data"); head.setUint32(40, size, true);
    silences.set(src, URL.createObjectURL(new Blob([head.buffer, new Uint8Array(size).fill(128)], { type: "audio/wav" })));
    if (silences.size > 8) {
      const [oldest, url] = silences.entries().next().value;
      silences.delete(oldest);
      URL.revokeObjectURL(url);
    }
  }
  return silences.get(src);
}

// Pictures and effects belong to what is being said, not to a second on the clock. Every language has its own pace:
// a time in one is found in another through the sentences (narration clips) they have in common.
// The clips of a language, as { key, start, end }. The key is the clip of the original it was translated from.
export function sentencesOf(languages, code) {
  const L = languages && languages[code];
  const spans = new Map();
  ((L && L.timing && L.timing.clips) || []).forEach((c) => {
    let key = c.part || c.id; // a clip cut in two still counts as one sentence
    for (let lang = L, hops = 0; lang && lang.from && hops < 9; lang = languages[lang.from], hops++) {
      const rec = (lang.source || []).find((s) => s.kind === "clip" && s.id === key);
      if (!rec) break;
      key = rec.of;
    }
    const span = spans.get(key);
    if (!span) spans.set(key, { key, start: c.start, end: c.end });
    else { span.start = Math.min(span.start, c.start); span.end = Math.max(span.end, c.end); }
  });
  return [...spans.values()];
}
export function mapTime(time, from, to) {
  if (!(time > 0)) return time;
  const there = new Map(to.map((s) => [s.key, s]));
  const pairs = from.filter((s) => there.has(s.key)).map((s) => ({ a: s, b: there.get(s.key) })).sort((p, q) => p.a.start - q.a.start);
  if (pairs.length === 0) return time;
  const along = (a0, a1, b0, b1) => (a1 > a0 ? b0 + ((time - a0) / (a1 - a0)) * (b1 - b0) : b0);
  const i = pairs.findLastIndex((p) => p.a.start <= time);
  const here = pairs[i], next = pairs[i + 1];
  let out;
  if (!here) out = along(0, next.a.start, 0, next.b.start);
  else if (time <= here.a.end) out = along(here.a.start, here.a.end, here.b.start, here.b.end);
  else if (!next) out = here.b.end + time - here.a.end;
  else if (next.b.start >= here.b.end) out = along(here.a.end, next.a.start, here.b.end, next.b.start);
  // The two sentences around it were put in another order: stay with the nearer one.
  else if (time - here.a.end <= next.a.start - time) out = here.b.end + time - here.a.end;
  else out = Math.max(0, next.b.start - (next.a.start - time));
  return Math.round(out * 100) / 100;
}
// The times of a keyframe ({ time }) or picture ({ start, end }) in a language. `home` holds the language they were set in
// and their times there; without it, they were set in `current`.
export const TIME_KEYS = ["time", "start", "end"];
export function timesIn(item, code, current, languages) {
  const home = item.home && languages && languages[item.home.lang] ? item.home : { ...item, lang: current };
  const from = home.lang === code ? null : sentencesOf(languages, home.lang), to = from && sentencesOf(languages, code);
  return Object.fromEntries(TIME_KEYS.filter((k) => typeof home[k] === "number").map((k) => [k, from ? mapTime(home[k], from, to) : home[k]]));
}

// The lines that subtitles show one at a time: a sentence, or a piece of a long one, and never the start of the next.
// `timing`: { words, clips } as it is saved; without clips the sentences are told by their punctuation.
export function captionLines(timing) {
  const lines = [];
  for (const sentence of sentencesIn(timing)) {
    const size = sentence.length / Math.ceil(sentence.length / 8);
    for (let a = 0; a < sentence.length;) {
      let b = Math.min(sentence.length, Math.round(a + size));
      if (b < sentence.length) b = [b, b - 1, b + 1, b - 2, b + 2].find((n) => n > a + 1 && n < sentence.length - 1 && /[,;:–—，、；：]$/.test(sentence[n - 1].word)) || b;
      if (sentence.length - b === 1) b++;
      lines.push(sentence.slice(a, b));
      a = b;
    }
  }
  return lines.sort((p, q) => p[0].start - q[0].start);
}
function sentencesIn({ words = [], clips } = {}) {
  const ends = new Set(), out = [];
  let at = 0, from = 0;
  (clips || []).forEach((c) => ends.add((at += c.count) - 1));
  words.forEach(({ word, end }, i) => {
    const next = words[i + 1];
    // "St." and "J." do not end a sentence.
    const stops = /[.!?…。！？]["'”’»)\]\u00a0]*$/.test(word) && !/^(\p{Lu}\p{L}{0,2}|\p{L})\.$/u.test(word);
    if (next && !ends.has(i) && !stops && next.start - end <= 1) return;
    out.push(words.slice(from, i + 1));
    from = i + 1;
  });
  return out;
}
// The line to show at a time, a little longer than it is said, and the last word said: { line, word }. Null in a silence.
export function captionAt(lines, time) {
  const line = lines.findLast((l) => l[0].start <= time);
  return line && time - line[line.length - 1].end < 1.5 ? { line, word: line.findLast((w) => w.start <= time) } : null;
}

// Give each track its audio element. Narration clips cut from one recording share a single element.
export function attachAudio(tracks, toUrl = (src) => src) {
  tracks.forEach((tr) => {
    if (tr.el || tr.type === "tts" || !tr.src) return;
    const same = tr.clip && tracks.find((o) => o.clip && o.el && o.src === tr.src);
    tr.el = same ? same.el : new Audio(resolveSource(toUrl(tr.src)));
    tr.el.preload = "auto";
  });
}

export class Player {
  constructor(opts = {}) {
    const { container, audio = {}, themeColor = "#954747" } = opts;
    this.containerEl = typeof container === "function" ? container() : document.querySelector(container);
    this.audio = audio.src ? new Audio(resolveSource(audio.src)) : new Audio(); // the sound can also come later, with setSource
    this.audio.preload = "metadata";
    this._title = audio.title || "Untitled";
    this._artist = audio.artist || "";
    this._theme = themeColor;
    this._speeds = [1, 1.25, 1.5, 2, 0.75];
    this._speedIdx = 0;
    this._seeking = false;

    this._render();
    this._bind();
  }

  get currentTime() {
    return this.audio ? this.audio.currentTime : 0;
  }

  get duration() {
    return this.audio && isFinite(this.audio.duration) ? this.audio.duration : 0;
  }

  get paused() {
    return this.audio ? this.audio.paused : true;
  }

  play() {
    return this.audio.play();
  }

  pause() {
    this.audio.pause();
  }

  toggle() {
    return this.audio.paused ? this.play() : this.pause();
  }

  seek(t) {
    const val = Math.max(0, Number(t) || 0);
    if (this.audio.readyState >= 1) {
      this.audio.currentTime = val;
    } else {
      const onMeta = () => {
        this.audio.currentTime = val;
        this.audio.removeEventListener("loadedmetadata", onMeta);
      };
      this.audio.addEventListener("loadedmetadata", onMeta);
    }
  }

  // Change the narration, keeping position and play state.
  setSource(src) {
    src = resolveSource(src);
    if (!src || this.audio.src === new URL(src, document.baseURI).href) return;
    const time = this.currentTime;
    const wasPlaying = !this.paused;
    this.audio.src = src;
    if (time > 0) this.seek(time);
    if (wasPlaying) this.play().catch(() => {});
  }

  setVolume(volume) {
    this.audio.volume = Math.max(0, Math.min(1, volume ?? 1));
  }

  on(event, fn) {
    this.audio.addEventListener(event, fn);
  }

  setMeta({ title, artist } = {}) {
    if (title !== undefined) {
      this._title = title;
      if (this._titleEl) this._titleEl.textContent = title || "Untitled";
    }
    if (artist !== undefined) {
      this._artist = artist;
      if (this._artistEl) this._artistEl.textContent = artist || "";
    }
  }

  // The names of the controls, for those who hear them read out.
  setLanguage(lang) {
    const t = labelsFor(lang);
    [[this._seekEl, t.seek], [this._speedBtn, t.speed], [this._rwBtn, t.back], [this._playBtn, t.play], [this._fwBtn, t.forward]]
      .forEach(([control, name]) => control && control.setAttribute("aria-label", name));
  }

  _fmt(sec) {
    if (!isFinite(sec) || sec < 0) return "00:00";
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  _render() {
    if (!this.containerEl) return;
    this.containerEl.innerHTML = `
      <div class="em-player" style="--em-theme:${this._theme}">
        <style>
          .em-player{font-family:system-ui,-apple-system,sans-serif;color:#222;display:flex;flex-direction:column;gap:6px;width:100%}
          .em-seek{width:100%;accent-color:var(--em-theme);cursor:pointer;margin:0;height:24px}
          .em-row{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
          .em-meta{min-width:0;flex:1 1 120px}
          .em-artist{font-size:.75rem;color:#555;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
          .em-title{font-size:.95rem;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
          .em-controls{display:flex;align-items:center;gap:6px}
          .em-btn{background:transparent;border:1px solid #858585;color:#333;border-radius:999px;min-width:44px;height:44px;padding:0 8px;cursor:pointer;font-size:.78rem;font-weight:700;display:inline-flex;align-items:center;justify-content:center}
          .em-btn:hover{background:#f4f4f5}
          .em-play{background:var(--em-theme);border-color:var(--em-theme);color:#fff;width:48px;height:48px;font-size:.95rem}
          .em-play:hover{opacity:.9;background:var(--em-theme)}
          .em-time{font-size:.78rem;font-family:ui-monospace,monospace;color:#555;white-space:nowrap}
          @media (pointer:coarse){.em-seek{height:44px}.em-player{gap:0}}
        </style>
        <input class="em-seek" type="range" min="0" max="100" step="0.1" value="0" aria-label="Seek audio position">
        <div class="em-row">
          <div class="em-meta">
            <div class="em-artist"></div>
            <div class="em-title"></div>
          </div>
          <div class="em-controls">
            <button type="button" class="em-btn em-speed" aria-label="Playback speed">1.0x</button>
            <button type="button" class="em-btn em-rw" aria-label="Rewind 10 seconds">-10s</button>
            <button type="button" class="em-btn em-play" aria-label="Play or pause">▶</button>
            <button type="button" class="em-btn em-fw" aria-label="Forward 10 seconds">+10s</button>
          </div>
          <div class="em-time">00:00 / 00:00</div>
        </div>
      </div>
    `;
    this._seekEl = this.containerEl.querySelector(".em-seek");
    this._artistEl = this.containerEl.querySelector(".em-artist");
    this._titleEl = this.containerEl.querySelector(".em-title");
    this._playBtn = this.containerEl.querySelector(".em-play");
    this._speedBtn = this.containerEl.querySelector(".em-speed");
    this._rwBtn = this.containerEl.querySelector(".em-rw");
    this._fwBtn = this.containerEl.querySelector(".em-fw");
    this._timeEl = this.containerEl.querySelector(".em-time");
    this.setMeta({ title: this._title, artist: this._artist });
  }

  _bind() {
    if (!this.containerEl) return;
    const showTime = (at) => {
      const text = `${this._fmt(at)} / ${this._fmt(this.duration)}`;
      if (this._timeEl.textContent !== text) this._timeEl.textContent = text;
      if (this._seekEl.getAttribute("aria-valuetext") !== text) this._seekEl.setAttribute("aria-valuetext", text); // not a number of seconds
    };
    const syncTime = () => {
      const dur = this.duration;
      const cur = this.currentTime;
      if (!this._seeking && dur > 0) {
        this._seekEl.max = dur;
        this._seekEl.value = cur;
      }
      showTime(cur);
    };
    const syncPlay = () => {
      this._playBtn.textContent = this.paused ? "▶" : "❚❚";
    };

    this.audio.addEventListener("loadedmetadata", syncTime);
    this.audio.addEventListener("timeupdate", syncTime);
    this.audio.addEventListener("play", syncPlay);
    this.audio.addEventListener("pause", syncPlay);
    this.audio.addEventListener("ended", syncPlay);

    this._playBtn.onclick = () => this.toggle();
    this._rwBtn.onclick = () => this.seek(this.currentTime - 10);
    this._fwBtn.onclick = () => this.seek(this.currentTime + 10);
    this._speedBtn.onclick = () => {
      this._speedIdx = (this._speedIdx + 1) % this._speeds.length;
      const rate = this._speeds[this._speedIdx];
      this.audio.defaultPlaybackRate = rate; // keeps the speed when the source changes
      this.audio.playbackRate = rate;
      this._speedBtn.textContent = `${rate}x`;
    };
    this._seekEl.oninput = () => {
      this._seeking = true;
      showTime(parseFloat(this._seekEl.value));
    };
    this._seekEl.onchange = () => {
      this._seeking = false;
      this.seek(parseFloat(this._seekEl.value));
    };
  }
}

// Volume and position of an audio track over time. `keyframes` holds { time, gain, x, y, z }: the gain multiplies the volume
// of the track. With `spatial`, the sound comes from x metres to the right of the listener, y in front and z above;
// `pos` is the place when there are no keyframes.
export const hasShape = (tr) => !!tr && (!!tr.spatial || (tr.keyframes || []).length > 0);
export function shapeAt(tr, time) {
  const full = (k) => ({ gain: k.gain ?? 1, x: k.x ?? 0, y: k.y ?? 1, z: k.z ?? 0 });
  const keys = (tr && tr.keyframes) || [];
  if (keys.length === 0) return { ...full((tr && tr.pos) || {}), gain: 1 };
  const i = keys.findLastIndex((k) => k.time <= time);
  if (i === -1 || i === keys.length - 1) return full(keys[Math.max(0, i)]);
  const a = full(keys[i]), b = full(keys[i + 1]), share = (time - keys[i].time) / (keys[i + 1].time - keys[i].time);
  return Object.fromEntries(Object.keys(a).map((k) => [k, a[k] + (b[k] - a[k]) * share]));
}
// The Web Audio nodes that give a sound its volume and position.
export class ShapeNodes {
  constructor(ctx, out = ctx.destination) {
    this.ctx = ctx;
    this.out = out;
    this.input = ctx.createGain();
    this.dry = ctx.createGain();
    this.input.connect(this.dry).connect(out);
  }

  // From now (`at` on the audio clock, `time` in the guide) on, follow the keyframes. They are handed over ahead of time,
  // so the movement is smooth and goes on when the page is in the background.
  follow(tr, volume, time, rate = 1, at = this.ctx.currentTime, fromStart = false) {
    const spatial = !!(tr && tr.spatial);
    if (spatial && !this.panner) {
      this.panner = this.ctx.createPanner();
      Object.assign(this.panner, { panningModel: "HRTF", distanceModel: "inverse", refDistance: 1, rolloffFactor: 1 });
      this.wet = this.ctx.createGain();
      this.input.connect(this.panner).connect(this.wet).connect(this.out);
    }
    this.dry.gain.value = spatial ? 0 : 1;
    if (this.wet) this.wet.gain.value = spatial ? 1 : 0;
    const settle = fromStart ? 0 : 0.03; // no clicks
    const now = shapeAt(tr, time + settle * rate);
    const later = ((tr && tr.keyframes) || []).filter((k) => k.time > time + settle * rate).map((k) => ({ when: at + (k.time - time) / rate, ...shapeAt({ keyframes: [k] }, k.time) }));
    const params = [[this.input.gain, (s) => s.gain * volume]];
    // Web Audio has y pointing up and z pointing backwards.
    if (spatial) params.push([this.panner.positionX, (s) => s.x], [this.panner.positionY, (s) => s.z], [this.panner.positionZ, (s) => -s.y]);
    params.forEach(([param, value]) => {
      const before = param.value;
      param.cancelScheduledValues(at);
      param.setValueAtTime(fromStart ? value(now) : before, at);
      if (settle) param.linearRampToValueAtTime(value(now), at + settle);
      later.forEach((s) => param.linearRampToValueAtTime(value(s), s.when));
    });
  }
}

// The voice of this device to read a text with. Given only a language, some browsers use the voice of the system's language
// all the same, so one that speaks it is looked for here. Undefined when the device has none.
export function pickVoice(voices, voiceURI, lang) {
  voices = voices.filter((v) => !silentVoices.has(v.voiceURI));
  const chosen = voiceURI && voices.find((v) => v.voiceURI === voiceURI);
  return chosen || (lang ? rankVoices(voices, lang)[0] : undefined);
}

// Apple's robotic voices, and the ones made for fun (they sing, whisper or bubble).
const ROBOTIC = /^(eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley|fred|junior|kathy|ralph)\b/i;
const FUNNY = /^(albert|bad news|bahh|bells|boing|bubbles|cellos|deranged|good news|hysterical|jester|organ|pipe organ|superstar|trinoids|whisper|wobble|zarvox)\b/i;
export const isOddVoice = (v) => ROBOTIC.test(v.name) || FUNNY.test(v.name);

// The voices that speak a language, the best ones first.
export function rankVoices(voices, lang) {
  const tag = (l) => String(l).toLowerCase().replace(/_/g, "-"), want = tag(lang), base = want.split("-")[0];
  const score = (v) => (v.default ? 8 : 0) + (tag(v.lang) === want ? 4 : 0) + (/premium|enhanced|natural|siri|google/i.test(v.name) ? 2 : 0)
    - (FUNNY.test(v.name) ? 20 : ROBOTIC.test(v.name) ? 6 : 0)
    - (/\(.+\)/.test(v.name) ? 1 : 0); // "Daniel (French (France))": on some Macs it is listed but says nothing
  return voices.filter((v) => tag(v.lang).split("-")[0] === base).sort((a, b) => score(b) - score(a));
}

// Voices that turned out to say nothing: listed without being installed, or online ones without a network.
const silentVoices = new Set();

// Says a text with the best voice there is. When that one stays silent, the next best takes over.
// `onutterance` gets each attempt, `onword` the position in the text, `onend` is called once at the end.
export function speakText(text, { lang, voiceURI, rate = 1, volume = 1, onutterance = () => {}, onword = () => {}, onend = () => {} }) {
  const synth = window.speechSynthesis;
  const u = new SpeechSynthesisUtterance(text);
  Object.assign(u, { rate, volume, lang });
  const voice = pickVoice(synth.getVoices(), voiceURI, lang);
  if (voice) { u.voice = voice; u.lang = voice.lang; }
  let startedAt = null, heard = false, over = false, late = 0;
  const finish = (silent) => {
    if (over) return;
    over = true;
    clearTimeout(late);
    if (!silent || !voice) return onend(u);
    if (onutterance(null, u) === false) return; // it was stopped, which says nothing about the voice
    silentVoices.add(voice.voiceURI);
    speakText(text, { lang, voiceURI, rate, volume, onutterance, onword, onend });
  };
  u.onstart = () => { startedAt = performance.now(); clearTimeout(late); };
  u.onboundary = (e) => { heard = true; onword(e.charIndex, u); };
  // Speech takes some 60 ms a letter; far less than that, without a single word reported, was silence.
  u.onend = () => finish(!heard && startedAt !== null && text.length >= 8 && performance.now() - startedAt < (text.length * 20) / rate);
  u.onerror = (e) => finish(/^(network|synthesis-|language-|voice-)/.test(e?.error || ""));
  onutterance(u); // before cancelling, so that the end of the last one is known to be old
  synth.cancel();
  synth.speak(u);
  if (voice && voice.localService === false) late = setTimeout(() => { if (startedAt === null && !synth.paused) finish(true); }, 2500);
}

// Keeps the extra audio and text-to-speech tracks in step with the main player.
export class TrackMixer {
  constructor(player, defaultLang = () => document.documentElement.lang) {
    this.player = player;
    this._defaultLang = defaultLang; // for speech tracks without a language of their own
    this._playing = new Set(); // audio elements started here
    this._speech = new Map(); // tts track -> { active, pos, done, pausedAt }
    this._current = null; // { track, utterance } being spoken
    this._last = null; // { time, at, paused } of the previous sync
    this._waiting = null; // clip that is due while the one before is still being spoken
    this._elements = new Set();
    this._unlocked = new WeakSet();
    if ("speechSynthesis" in window) window.speechSynthesis.getVoices(); // some browsers only start loading the list now
    this._ctx = null; // Web Audio, only when a track has keyframes or a position
    this._shapes = new WeakMap(); // audio element -> { nodes, state, anchor }
    this._open = new Map(); // address -> may Web Audio use it? (undefined while finding out)
    this._twin = null; // { src, el } the main narration, when it has keyframes
    this.onblocked = () => {}; // a file on another site that only allows plain playback
    player.on("pause", () => this._playing.forEach((el) => el.pause()));
    // Safari only plays an audio element later on if it was started once during a tap or key press.
    ["click", "keydown"].forEach((ev) => document.addEventListener(ev, () => this._unlock(), true));
  }

  _unlock() {
    if (this._ctx && this._ctx.state !== "running") this._ctx.resume().catch(() => {});
    this._elements.forEach((el) => {
      if (this._unlocked.has(el) || !el.paused) return;
      this._unlocked.add(el);
      el.muted = true;
      const done = () => { if (!this._playing.has(el)) el.pause(); el.muted = false; };
      el.play().then(done, done);
    });
  }

  // False when a file is on a site that does not let other pages process its sound.
  canShape(src) {
    if (!src) return true;
    const url = new URL(src, document.baseURI);
    if (!this._open.has(url.href)) {
      const local = url.protocol === "blob:" || url.protocol === "data:";
      if (local || !/^http/.test(url.protocol) || url.origin === location.origin) this._open.set(url.href, local || /^http/.test(url.protocol));
      else {
        this._open.set(url.href, undefined);
        const stop = new AbortController();
        fetch(url.href, { signal: stop.signal }).then((res) => { stop.abort(); return res.ok; }, () => false).then((ok) => {
          this._open.set(url.href, ok);
          if (!ok) this.onblocked(src);
        });
      }
    }
    return this._open.get(url.href);
  }

  _canRoute(src) {
    const open = this.canShape(src);
    return !!open && !!this._ctx && this._ctx.state === "running";
  }

  // Set the volume of an element, through Web Audio once `shape` asks for more than a fixed volume.
  _setSound(el, volume, shape, time) {
    let s = this._shapes.get(el);
    if (!s) {
      if (!hasShape(shape) || !this._canRoute(el.src)) {
        el.volume = Math.max(0, Math.min(1, volume * shapeAt(shape, time).gain));
        return;
      }
      if (/^http/.test(el.src) && new URL(el.src).origin !== location.origin) {
        el.crossOrigin = "anonymous";
        el.src = el.src; // load it again, this time allowed for processing
      }
      s = { nodes: new ShapeNodes(this._ctx) };
      this._ctx.createMediaElementSource(el).connect(s.nodes.input);
      this._shapes.set(el, s);
    }
    el.volume = 1;
    const rate = this.player.audio.playbackRate, anchor = this._ctx.currentTime - time / rate;
    const state = JSON.stringify([volume, rate, shape && [shape.spatial, shape.pos, shape.keyframes]]);
    if (s.state === state && Math.abs(anchor - s.anchor) < 0.1) return;
    Object.assign(s, { state, anchor });
    s.nodes.follow(shape, volume, time, rate);
  }

  // The main narration is the clock. When it has keyframes it runs silently, and a second element is heard instead:
  // an element handed to Web Audio can never be taken back, not even when another file is loaded into it.
  _syncMain(main, time) {
    const audio = this.player.audio;
    let twin = null;
    if (main && !isSilence(main.src) && hasShape(main) && this._canRoute(audio.src)) {
      if (!this._twin || this._twin.src !== audio.src) {
        this._twin = { src: audio.src, el: new Audio(audio.src) };
        this._twin.el.preload = "auto";
      }
      twin = { ...main, el: this._twin.el, start: 0, trimStart: 0, duration: 0 };
    }
    audio.muted = !!twin;
    if (main) this.player.setVolume((main.volume ?? 1) * (hasShape(main) ? shapeAt(main, time).gain : 1));
    return twin;
  }

  // The keyframes of a silent main track are for the whole written narration.
  _shapeOf(tr) {
    return tr.clip && this._main && isSilence(this._main.src) ? this._main : tr;
  }

  // Call regularly with the extra tracks, and the main narration.
  sync(tracks, time, isPaused, main = null) {
    this._main = main;
    if (!this._ctx && [main, ...tracks].some(hasShape)) {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (Context) this._ctx = new Context({ latencyHint: "playback" });
    }
    const twin = this._syncMain(main, time);
    if (twin) tracks = [...tracks, twin];
    const now = performance.now(), last = this._last;
    const played = last && !last.paused ? ((now - last.at) / 1000) * this.player.audio.playbackRate : 0;
    const jumped = !!last && (time < last.time - 0.1 || time > last.time + played + 0.6);
    this._from = last && !last.paused && !jumped ? last.time : null; // set while simply playing on
    this._last = { time, at: now, paused: isPaused };
    if (jumped) {
      this._waiting = null;
      if (this._current) { const { track } = this._current; this._stopSpeech(track); this._speech.delete(track); }
      this._speech.forEach((s, tr) => { if (s.active) this._speech.delete(tr); });
    }
    const elements = new Set(tracks.map((tr) => tr.el));
    this._elements = new Set([...elements].filter(Boolean));
    this._playing.forEach((el) => {
      if (!elements.has(el)) { el.pause(); this._playing.delete(el); }
    });
    this._speech.forEach((_, tr) => {
      if (!tracks.includes(tr)) { this._stopSpeech(tr); this._speech.delete(tr); }
    });
    // Clips can share an element: the one that started last has it.
    const heard = new Map();
    tracks.forEach((tr) => {
      if (tr.type === "tts") this._syncSpeech(tr, time, isPaused);
      else if (tr.el) {
        const before = heard.get(tr.el);
        const now = this._isDue(tr, time) && !(before && (before.start || 0) > (tr.start || 0));
        if (now || !before) heard.set(tr.el, now ? tr : null);
      }
    });
    heard.forEach((tr, el) => this._syncAudio(tr, el, time, isPaused));
  }

  _isDue(tr, time) {
    const start = tr.start || 0;
    const dur = tr.duration > 0 ? tr.duration : tr.el.duration || 0;
    return time >= start && (dur <= 0 || time <= start + dur);
  }

  _syncAudio(tr, el, time, isPaused) {
    if (tr && !isPaused) {
      const start = tr.start || 0;
      const rate = this.player.audio.playbackRate;
      if (el.playbackRate !== rate) el.playbackRate = rate;
      const target = (tr.trimStart || 0) + (time - start);
      if (Math.abs(el.currentTime - target) > 0.35) el.currentTime = target;
      this._setSound(el, tr.volume ?? 1, this._shapeOf(tr), time);
      if (el.paused) el.play().catch(() => {});
      this._playing.add(el);
    } else if (!el.paused) {
      el.pause();
    }
  }

  _syncSpeech(tr, time, isPaused) {
    if (!("speechSynthesis" in window) || !tr.ttsText) return;
    const start = tr.start || 0;
    const dur = tr.duration > 0 ? tr.duration : Math.max(2, tr.ttsText.length * 0.08);
    const state = this._speech.get(tr);
    // The length of a written clip is an estimate: let the voice finish its sentence.
    const spare = tr.clip && state && state.active && !state.done && this._current && this._current.track === tr ? 3 : 0;
    if (time < start || time > start + dur + spare) {
      if (state) { this._stopSpeech(tr); this._speech.delete(tr); }
      return;
    }
    if (isPaused) {
      if (state && state.active) {
        this._stopSpeech(tr);
        state.active = false;
        state.pausedAt = time;
      }
      return;
    }
    if (state && state.active) return;
    // A slow voice finishes its sentence before the next clip starts.
    if (tr.clip && this._current && this._current.track !== tr && this._current.track.clip) { this._waiting = tr; return; }
    // Carry on where a pause stopped it, unless the listener has moved elsewhere meanwhile.
    const resuming = state && Math.abs(time - state.pausedAt) < 0.5;
    const fromStart = this._waiting === tr || time - start < 0.3 || (this._from !== null && this._from <= start);
    const pos = resuming ? state.pos : fromStart ? 0 : charAt(tr.ttsText, (time - start) / dur);
    const next = { active: true, pos, done: resuming && state.done, heard: resuming && state.heard, pausedAt: -1 };
    if (this._waiting === tr) this._waiting = null;
    this._speech.set(tr, next);
    if (!next.done) this._speak(tr, next, time);
  }

  _speak(tr, state, time) {
    const from = state.pos;
    const isCurrent = (u) => this._current && this._current.utterance === u;
    speakText(tr.ttsText.slice(from), {
      lang: tr.lang || this._defaultLang() || "it-IT",
      voiceURI: tr.voiceURI,
      rate: Math.min(10, (tr.rate || 1) * this.player.audio.playbackRate),
      volume: Math.min(1, (tr.volume ?? 1) * shapeAt(this._shapeOf(tr), time).gain), // a voice keeps the volume it starts with
      onutterance: (u, failed) => { if (!u) return !!isCurrent(failed); this._current = { track: tr, utterance: u }; },
      onword: (char, u) => { if (isCurrent(u)) { state.pos = from + char; state.heard = true; } },
      onend: (u) => { if (isCurrent(u)) { state.done = true; this._current = null; } },
    });
  }

  // The time to show subtitles for: that of the word being spoken, when the voice reports its words.
  // `clipOf` gives the { words, end } of a clip id.
  voiceTime(time, clipOf) {
    for (const [tr, s] of this._speech) {
      if (!tr.clip || !s.heard || !(s.active || Math.abs(time - s.pausedAt) < 0.5)) continue;
      const clip = clipOf(tr.clip);
      if (!clip) continue;
      if (s.done) return Math.max(time, clip.end + 0.01);
      const word = clip.words[tr.ttsText.slice(0, s.pos).split(" ").length - 1];
      if (word) return (word.start + word.end) / 2;
    }
    return time;
  }

  _stopSpeech(tr) {
    if (!this._current || this._current.track !== tr) return;
    this._current = null;
    window.speechSynthesis.cancel();
  }
}

// Where the word begins that is due after a share (0 to 1) of the text, longer words taking longer.
function charAt(text, share) {
  const words = text.split(" ");
  const total = words.reduce((n, w) => n + w.length + 2, 0);
  let at = 0, char = 0;
  for (const [i, w] of words.entries()) {
    at += w.length + 2;
    if (at / total > share || i === words.length - 1) break;
    char += w.length + 1;
  }
  return char;
}

// The picture, video or model to show at a time. Between two of them the last one stays on screen.
export function cueAt(cues, time) {
  const usable = cues.filter((c) => c.src);
  const due = usable.find((c) => time >= (c.start ?? 0) && time <= (c.end ?? Infinity));
  if (due) return due;
  const past = usable.filter((c) => (c.end ?? Infinity) < time);
  if (past.length) return past.reduce((a, b) => (b.end > a.end ? b : a));
  return usable.reduce((a, b) => (!a || (b.start ?? 0) < (a.start ?? 0) ? b : a), null);
}

// The two layers of a video (blurred behind, sharp in front), kept in step with the player.
export class VideoLayers {
  constructor(videos, player) {
    this.videos = videos;
    this.player = player;
    this._jumped = new WeakMap(); // video -> when it was last moved
    this._unlocked = new WeakSet();
    videos.forEach((v) => { v.preload = "auto"; });
    // Phones only load and start a video later on if it was started once during a tap.
    ["click", "keydown"].forEach((ev) => document.addEventListener(ev, () => this._unlock(), true));
  }

  _unlock() {
    this.videos.forEach((v) => {
      if (this._unlocked.has(v) || !v.getAttribute("src") || !v.paused) return;
      this._unlocked.add(v);
      const muted = v.muted;
      v.muted = true;
      const done = () => { if (!this._playing) v.pause(); v.muted = muted; };
      v.play().then(done, done);
    });
  }

  _load(cue, src) {
    this.videos.forEach((v, i) => {
      if (v.getAttribute("src") !== src) v.src = src;
      v.muted = i > 0 || cue.muted !== false;
    });
  }

  // Call regularly with the video that is due, if any. Otherwise the next one is loaded, to be there in time.
  sync(cues, due, time, isPaused, toUrl) {
    const cue = due && due.type === "video" ? due : null;
    this._playing = false;
    if (!cue) {
      const videos = cues.filter((c) => c.type === "video" && c.src);
      const next = videos.filter((c) => (c.start ?? 0) >= time).sort((a, b) => (a.start ?? 0) - (b.start ?? 0))[0] || videos[0];
      if (next) this._load(next, toUrl(next.src));
      this.videos.forEach((v) => { if (this._unlocked.has(v) && !v.paused && v.readyState > 1) v.pause(); });
      return;
    }
    this._load(cue, toUrl(cue.src));
    const end = cue.end ?? Infinity, ended = time > end; // then the last frame stays
    const now = performance.now(), rate = this.player.audio.playbackRate;
    this._playing = !isPaused && !ended;
    this.videos.forEach((v) => {
      if (v.playbackRate !== rate) v.playbackRate = rate;
      if (this._playing) { if (v.paused) v.play().catch(() => {}); } else if (!v.paused) v.pause();
      if (v.readyState < 1 || v.seeking) return; // asking again would only start the search over
      const into = Math.max(0, Math.min(time, end) - (cue.start ?? 0));
      const length = v.duration > 0 && isFinite(v.duration) ? v.duration : 0;
      const target = length ? into % length : into; // a video shorter than its place starts again
      const off = Math.abs(v.currentTime - target), apart = length ? Math.min(off, length - off) : off;
      const wait = this._playing ? 1000 : 0; // a slow connection needs time to catch up
      if (apart > 0.3 && now - (this._jumped.get(v) ?? -Infinity) >= wait) {
        this._jumped.set(v, now);
        v.currentTime = target;
      }
    });
  }
}

// The marker while the view moves on from keyframe k1 to k2. When the next one has no marker, this one stays on what it marks
// instead of following the view. Undefined when it moves along with the view.
export const markBetween = (k1, k2) => (k2.type === "none" && k1.type !== "none" ? { x: k1.x, y: k1.y, radius: k1.radius ?? 5, points: k1.points } : undefined);

// A keyframe can mark a second spot, `also`: { type, x, y, radius, points }. It is there as long as the first one.
export function alsoBetween(k1, k2, share) {
  const a = k1.also, b = k2.also, mix = (p, q) => p + (q - p) * share;
  if (!a || !b || a.type !== b.type || (a.points || []).length !== (b.points || []).length) return a;
  return { ...a, x: mix(a.x, b.x), y: mix(a.y, b.y), radius: mix(a.radius ?? 5, b.radius ?? 5), points: (a.points || []).map((p, i) => ({ x: mix(p.x, b.points[i].x), y: mix(p.y, b.points[i].y) })) };
}
// Everything a state marks, one after the other.
export const marksOf = (state) => [{ ...state, ...state.mark }, ...(state.also ? [{ ...state, ...state.also }] : [])];

// How far a mark reaches, in percent of the picture: [left, right, top, bottom].
function reach(s, aspect) {
  if (s.type === "polygon" && s.points?.length > 2) {
    const xs = s.points.map((p) => p.x), ys = s.points.map((p) => p.y);
    return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  }
  const rx = s.type === "circle" ? (s.radius ?? 5) / Math.sqrt(aspect) : 0, ry = rx * aspect;
  return [s.x - rx, s.x + rx, s.y - ry, s.y + ry].map((v) => Math.max(0, Math.min(100, v)));
}
// Where to look: at x, y, or with two spots between them and no closer than shows both on this screen.
// `ends`: [k1, k2, share] while the view moves from one keyframe to another.
export function viewAt(state, stage, box) {
  if (state.ends) {
    const [k1, k2, share] = state.ends, a = viewAt(k1, stage, box), b = viewAt(k2, stage, box);
    return { x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share, zoom: a.zoom + (b.zoom - a.zoom) * share };
  }
  const { x, y, zoom } = state, w = stage.clientWidth, h = stage.clientHeight;
  if (!state.also || !w || !h) return { x, y, zoom };
  const all = marksOf(state).map((s) => reach(s, w / h)), side = (i) => Math[i % 2 ? "max" : "min"](...all.map((r) => r[i])), [left, right, top, bottom] = [0, 1, 2, 3].map(side);
  const most = 92 * Math.min(box.clientWidth / (w * Math.max(1, right - left)), box.clientHeight / (h * Math.max(1, bottom - top)));
  return { x: (left + right) / 2, y: (top + bottom) / 2, zoom: Math.max(1, Math.min(zoom, most)) };
}

// Zoom in with x, y (percent) in the middle, but never past the edge of the picture.
export function focusView(state, stage, box) {
  const { x, y, zoom } = viewAt(state, stage, box);
  const shift = (at, size, room) => {
    const full = size * zoom;
    const most = full > room ? ((full - room) / (2 * full)) * 100 : 0;
    return Math.max(-most, Math.min(most, 50 - at));
  };
  // translate() runs before scale(), so the offset is already multiplied by the zoom.
  return `scale(${zoom}) translate(${shift(x, stage.clientWidth, box.clientWidth)}%, ${shift(y, stage.clientHeight, box.clientHeight)}%)`;
}

// How a list of keyframes looks at a time from its first to its last one. `jump`: go to the next one at once, halfway.
export function stateAt(keys, time, jump) {
  const i = Math.max(0, keys.findLastIndex((k) => k.time <= time)), k1 = keys[i], k2 = keys[i + 1] || k1;
  const mix = (a, b) => a + (b - a) * share, t = k2.time > k1.time ? (time - k1.time) / (k2.time - k1.time) : 0;
  const eased = k1.easing === "ease-in" ? t * t : k1.easing === "ease-out" ? t * (2 - t) : t, share = jump ? Math.round(eased) : eased;
  const { type, color, alpha, thickness, effect, vSize } = k1, plain = (k) => !k.effect || k.effect === "none";
  // What is marked goes out of view on the way to a part that marks nothing: its effect fades first, or all there is to see is blurred.
  const fades = !plain(k1) && (plain(k2) || (k2.type === "none" && type !== "none"));
  return {
    type, color, alpha, thickness, effect, vSize, strength: fades ? Math.max(0, 1 - 2 * share) : 1,
    x: mix(k1.x, k2.x), y: mix(k1.y, k2.y), zoom: mix(k1.zoom, k2.zoom), radius: mix(k1.radius ?? 5, k2.radius ?? 5),
    mark: markBetween(k1, k2), also: alsoBetween(k1, k2, share), ends: k1.also || k2.also ? [k1, k2, share] : undefined,
    cameraOrbit: share < 0.5 ? k1.cameraOrbit : k2.cameraOrbit || k1.cameraOrbit, cameraTarget: share < 0.5 ? k1.cameraTarget : k2.cameraTarget || k1.cameraTarget,
    points: type === "polygon" && k1.points && k2.points && k1.points.length === k2.points.length ? k1.points.map((p, n) => ({ x: mix(p.x, k2.points[n].x), y: mix(p.y, k2.points[n].y) })) : k1.points,
  };
}
// The CSS filter for the picture around what is highlighted.
export function effectOf(states) {
  const { effect, strength: s = 1 } = states.find((st) => st.effect && st.effect !== "none") || {};
  if (!(s > 0)) return "none";
  return effect === "blur" ? `blur(${8 * s}px) brightness(${1 - 0.2 * s})` : effect === "grayscale" ? `grayscale(${s}) opacity(${1 - 0.3 * s})` : "none";
}
// A thin edge under each line of a drawing, dark under a light colour, so that it shows on any picture.
export function edgeLines(svg) {
  const edges = document.createElementNS("http://www.w3.org/2000/svg", "g");
  edges.setAttribute("class", "edges");
  for (const line of svg.querySelectorAll(":scope > [vector-effect]")) {
    const [r, g, b, a = 1] = (line.getAttribute("stroke").match(/[\d.]+/g) || []).map(Number), under = line.cloneNode();
    under.setAttribute("stroke", `rgba(${0.3 * r + 0.59 * g + 0.11 * b > 90 ? "0,0,0" : "255,255,255"},${0.6 * a})`);
    under.setAttribute("stroke-width", (parseFloat(line.getAttribute("stroke-width")) || 2) + 3);
    edges.append(under);
  }
  if (edges.firstChild) svg.prepend(edges);
}

// Whether subtitles at the bottom of the view would cover what is highlighted, while the top is free. `height`: what they take up there.
export function subtitlesOnTop(states, stage, box, height) {
  const { y, zoom } = states[0] ? viewAt(states[0], stage, box) : {}, tall = stage.clientHeight * zoom, room = box.clientHeight, aspect = stage.clientWidth / stage.clientHeight;
  if (!tall || !room) return false;
  const most = tall > room ? ((tall - room) / (2 * tall)) * 100 : 0, shift = Math.max(-most, Math.min(most, 50 - y)); // as in focusView
  const ends = states.flatMap(marksOf).flatMap((s) => {
    if (s.type === "polygon" && s.points?.length > 2) return s.points.map((p) => p.y);
    if (s.type === "circle") return [-1, 1].map((d) => s.y + d * (s.radius ?? 5) * Math.sqrt(aspect));
    if (s.type === "pointer") return [s.y, s.y + 3];
    return zoom > 1.05 ? [s.y - 5, s.y + 5] : [];
  }).map((at) => room / 2 + (tall * (at - 50 + shift)) / 100);
  if (!ends.length) return false;
  const low = Math.min(room, Math.max(...ends)) - (room - height), high = height - Math.max(0, Math.min(...ends));
  return low > 0 && low > high + 8;
}

// A guide in a language it does not have, translated on the visitor's device. `main`: the guide in its own language, `from`;
// `translate(texts)` gives the texts in the language `code`. With a `voice` for it the device reads the translation, one part
// after the other; else the visitor hears the original, with translated subtitles.
// Gives { main, L }: the original with its sentences marked, and the new language.
export async function automaticLanguage(main, from, code, voice, translate) {
  const words = main.timing?.words || [], tracks = main.audioTracks || [], cues = main.textCues || [], round = (v) => Math.round(v * 100) / 100;
  let clips = main.timing?.clips;
  if (!clips?.length) clips = sentencesIn({ words }).map((s, i) => ({ id: `s${i}`, start: s[0].start, end: s[s.length - 1].end, count: s.length }));
  const parts = []; // a clip cut in two is still one sentence
  let at = 0;
  for (const c of clips) {
    const key = c.part || c.id, text = words.slice(at, (at += c.count)).map((w) => w.word).join(" "), same = parts.find((p) => p.key === key);
    if (same) Object.assign(same, { end: Math.max(same.end, c.end), text: `${same.text} ${text}` }); else parts.push({ key, start: c.start, end: c.end, text });
  }
  parts.sort((a, b) => a.start - b.start);
  const spoken = voice && ((tracks[0]?.src && !isSilence(tracks[0].src)) || tracks.some((t) => t.clip)), reads = spoken ? tracks.filter((t, i) => i && t.type === "tts" && !t.clip) : [];
  const texts = await translate([main.description || "", ...cues.map((c) => c.text || ""), ...reads.map((t) => t.ttsText || ""), ...parts.map((p) => p.text)]);
  const description = texts.shift(), cueTexts = texts.splice(0, cues.length), readTexts = texts.splice(0, reads.length);

  let end = 0, last = 0;
  const here = parts.map((p, i) => {
    const dense = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(texts[i]), start = spoken ? round(end + Math.max(0, p.start - last)) : p.start;
    end = spoken ? round(start + Math.max(1.2, texts[i].length / (dense ? 5 : 16) + 0.5)) : p.end;
    last = p.end;
    const tokens = texts[i].replace(/([，。、；：！？])(?=.)/g, "$1 ").split(/\s+/).filter(Boolean), size = (w) => w.length + 2, total = tokens.reduce((n, w) => n + size(w), 0) || 1;
    let done = 0;
    return { key: p.key, id: `${p.key}-${code}`, text: texts[i], start, end, words: tokens.map((word) => ({ word, start: round(start + ((end - start) * done) / total), end: round(start + ((end - start) * (done += size(word))) / total) })) };
  });
  const moved = (time) => round(mapTime(time ?? 0, parts, here)), speech = (id, text, start, more) => ({ id, type: "tts", ttsText: text, voiceURI: "", lang: code, rate: 1, volume: 1, src: "", start, trimStart: 0, ...more });
  const textCues = cues.map((c, i) => ({ ...c, text: cueTexts[i], start: moved(c.start), end: moved(c.end) }));
  const audioTracks = !spoken ? tracks.map((t) => (t.type === "tts" ? { ...t, lang: t.lang || from } : t)) : [
    { ...tracks[0], src: "" },
    ...tracks.slice(1).filter((t) => !t.clip && t.type !== "tts").map((t) => ({ ...t, start: moved(t.start) })),
    ...reads.map((t, i) => ({ ...t, lang: code, voiceURI: "", ttsText: readTexts[i], start: moved(t.start) })),
    ...here.map((p) => speech(`voice-${p.id}`, p.text, p.start, { clip: p.id, duration: round(p.end - p.start) })),
  ];
  if (spoken) audioTracks[0].src = `silence:${Math.max(10, Math.ceil(Math.max(end, ...textCues.map((c) => c.end), ...audioTracks.slice(1).map((t) => (t.start || 0) + (t.duration || 0))) + 1))}`;
  return {
    main: parts.length ? { ...main, timing: { ...main.timing, clips } } : main,
    L: {
      label: nameOfLanguage(code), from, automatic: true, title: main.title, artist: main.artist, description, textCues, audioTracks,
      source: here.map((p) => ({ kind: "clip", of: p.key, id: p.id })),
      timing: here.length ? { words: here.flatMap((p) => p.words), clips: here.map(({ id, start, end, words }) => ({ id, start, end, count: words.length })) } : undefined,
    },
  };
}
export function nameOfLanguage(code) { // as its speakers call it
  try { const name = new Intl.DisplayNames([code], { type: "language" }).of(code); return name.charAt(0).toLocaleUpperCase(code) + name.slice(1); } catch { return code.toUpperCase(); }
}
// The languages that the translator of the visitor's browser can make from `from`, those of the visitor first.
const MORE_LANGUAGES = "en es fr de it pt zh ja ko ru ar hi bn tr vi th id nl pl uk ro cs el sv da fi hu no he bg hr sk sl lt ta te mr kn".split(" ");
export async function automaticLanguages(from, have) {
  if (!("Translator" in self)) return [];
  const base = (l) => l.toLowerCase().split("-")[0], seen = new Set([from, ...have].map(base)), wanted = [];
  for (const l of [...(navigator.languages || []), ...MORE_LANGUAGES]) if (!seen.has(base(l))) { seen.add(base(l)); wanted.push(/^zh-(hant|tw|hk)/i.test(l) ? "zh-Hant" : base(l)); }
  const able = (code) => Promise.race([Translator.availability({ sourceLanguage: base(from), targetLanguage: code }), new Promise((done) => setTimeout(done, 4000, "unavailable"))]).catch(() => "unavailable");
  const states = await Promise.all(wanted.map(able));
  return wanted.filter((c, i) => states[i] !== "unavailable");
}

// Turn GitHub, Dropbox and Wikipedia page links into direct file links.
export function normalizeMediaUrl(url) {
  if (!url) return url;
  // .../wiki/File:Name.jpg, or an article with the picture open: .../wiki/Article#/media/File:Name.jpg
  const wiki = url.match(/^https?:\/\/([a-z-]+)\.(?:m\.)?(wikipedia|wikimedia)\.org\/wiki\/(?:[^#]*#\/media\/)?[^/:#?]+:([^/#?]+\.([a-z0-9]+))(?:[?#].*)?$/i);
  if (wiki) {
    // Scans can be enormous: ask for at most 3840 pixels across.
    const size = /^(jpe?g|png|tiff?|webp)$/i.test(wiki[4]) ? "?width=3840" : "";
    return `https://${wiki[1]}.${wiki[2]}.org/wiki/Special:FilePath/${wiki[3]}${size}`;
  }
  const ghBlob = url.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/);
  if (ghBlob) return `https://raw.githubusercontent.com/${ghBlob[1]}/${ghBlob[2]}/${ghBlob[3]}`;
  if (/^https?:\/\/(www\.)?dropbox\.com\//.test(url)) {
    const direct = new URL(url);
    direct.searchParams.delete("dl");
    direct.searchParams.set("raw", "1");
    return direct.href;
  }
  return url;
}

// The words of the player itself, in the languages the editor offers. Others get the English ones.
const LABEL_KEYS = ["language", "info", "toTranscript", "toSubtitles", "seek", "speed", "back", "forward", "play", "transcript", "noTranscript", "model"];
const LABELS = {
  en: ["Language", "Info", "Switch to Transcript", "Switch to Subtitles", "Seek audio position", "Playback speed", "Rewind 10 seconds", "Forward 10 seconds", "Play or pause", "Audio transcript", "No transcript available.", "3D model of the artwork"],
  it: ["Lingua", "Info", "Mostra trascrizione", "Mostra sottotitoli", "Posizione nell'audio", "Velocità di riproduzione", "Indietro di 10 secondi", "Avanti di 10 secondi", "Riproduci o metti in pausa", "Trascrizione dell'audio", "Trascrizione non disponibile.", "Modello 3D dell'opera"],
  fr: ["Langue", "Infos", "Voir la transcription", "Voir les sous-titres", "Position dans l'audio", "Vitesse de lecture", "Reculer de 10 secondes", "Avancer de 10 secondes", "Lecture ou pause", "Transcription de l'audio", "Transcription non disponible.", "Modèle 3D de l'œuvre"],
  de: ["Sprache", "Info", "Transkript anzeigen", "Untertitel anzeigen", "Position im Audio", "Wiedergabegeschwindigkeit", "10 Sekunden zurück", "10 Sekunden vor", "Wiedergabe oder Pause", "Transkript des Audios", "Kein Transkript verfügbar.", "3D-Modell des Kunstwerks"],
  es: ["Idioma", "Información", "Ver transcripción", "Ver subtítulos", "Posición en el audio", "Velocidad de reproducción", "Retroceder 10 segundos", "Avanzar 10 segundos", "Reproducir o pausar", "Transcripción del audio", "Transcripción no disponible.", "Modelo 3D de la obra"],
  pt: ["Idioma", "Informações", "Ver transcrição", "Ver legendas", "Posição no áudio", "Velocidade de reprodução", "Recuar 10 segundos", "Avançar 10 segundos", "Reproduzir ou pausar", "Transcrição do áudio", "Transcrição não disponível.", "Modelo 3D da obra"],
  ru: ["Язык", "Инфо", "Показать текст", "Показать субтитры", "Позиция воспроизведения", "Скорость воспроизведения", "Назад на 10 секунд", "Вперёд на 10 секунд", "Воспроизведение или пауза", "Текст аудиозаписи", "Текст недоступен.", "3D-модель произведения"],
  zh: ["语言", "信息", "显示文稿", "显示字幕", "音频播放位置", "播放速度", "后退10秒", "前进10秒", "播放或暂停", "音频文稿", "没有可用的文稿。", "艺术品的3D模型"],
  ja: ["言語", "情報", "全文を表示", "字幕を表示", "音声の再生位置", "再生速度", "10秒戻る", "10秒進む", "再生または一時停止", "音声の文字起こし", "文字起こしはありません。", "作品の3Dモデル"],
  ko: ["언어", "정보", "전체 글 보기", "자막 보기", "오디오 재생 위치", "재생 속도", "10초 뒤로", "10초 앞으로", "재생 또는 일시정지", "오디오 전체 글", "전체 글이 없습니다.", "작품의 3D 모델"],
  nl: ["Taal", "Info", "Transcript tonen", "Ondertitels tonen", "Positie in de audio", "Afspeelsnelheid", "10 seconden terug", "10 seconden vooruit", "Afspelen of pauzeren", "Transcript van de audio", "Geen transcript beschikbaar.", "3D-model van het kunstwerk"],
  pl: ["Język", "Informacje", "Pokaż transkrypcję", "Pokaż napisy", "Pozycja w nagraniu", "Szybkość odtwarzania", "Cofnij o 10 sekund", "Przewiń o 10 sekund", "Odtwórz lub wstrzymaj", "Transkrypcja nagrania", "Transkrypcja niedostępna.", "Model 3D dzieła"],
  uk: ["Мова", "Інфо", "Показати текст", "Показати субтитри", "Позиція відтворення", "Швидкість відтворення", "Назад на 10 секунд", "Вперед на 10 секунд", "Відтворити або призупинити", "Текст аудіозапису", "Текст недоступний.", "3D-модель твору"],
  ro: ["Limbă", "Informații", "Arată transcrierea", "Arată subtitrările", "Poziția în înregistrare", "Viteza de redare", "Înapoi 10 secunde", "Înainte 10 secunde", "Redare sau pauză", "Transcrierea înregistrării", "Transcriere indisponibilă.", "Modelul 3D al operei"],
  cs: ["Jazyk", "Informace", "Zobrazit přepis", "Zobrazit titulky", "Pozice v nahrávce", "Rychlost přehrávání", "Zpět o 10 sekund", "Vpřed o 10 sekund", "Přehrát nebo pozastavit", "Přepis nahrávky", "Přepis není k dispozici.", "3D model díla"],
  el: ["Γλώσσα", "Πληροφορίες", "Εμφάνιση κειμένου", "Εμφάνιση υποτίτλων", "Θέση στον ήχο", "Ταχύτητα αναπαραγωγής", "Πίσω 10 δευτερόλεπτα", "Μπροστά 10 δευτερόλεπτα", "Αναπαραγωγή ή παύση", "Κείμενο του ήχου", "Δεν υπάρχει διαθέσιμο κείμενο.", "Τρισδιάστατο μοντέλο του έργου"],
  sv: ["Språk", "Info", "Visa transkription", "Visa undertexter", "Position i ljudet", "Uppspelningshastighet", "Bakåt 10 sekunder", "Framåt 10 sekunder", "Spela upp eller pausa", "Transkription av ljudet", "Ingen transkription tillgänglig.", "3D-modell av konstverket"],
  da: ["Sprog", "Info", "Vis transskription", "Vis undertekster", "Position i lyden", "Afspilningshastighed", "10 sekunder tilbage", "10 sekunder frem", "Afspil eller sæt på pause", "Transskription af lyden", "Ingen transskription tilgængelig.", "3D-model af kunstværket"],
  fi: ["Kieli", "Tiedot", "Näytä teksti", "Näytä tekstitys", "Kohta äänitteessä", "Toistonopeus", "10 sekuntia taaksepäin", "10 sekuntia eteenpäin", "Toista tai keskeytä", "Äänitteen teksti", "Tekstiä ei ole saatavilla.", "Teoksen 3D-malli"],
  hu: ["Nyelv", "Információ", "Átirat megjelenítése", "Feliratok megjelenítése", "Pozíció a hanganyagban", "Lejátszási sebesség", "Vissza 10 másodpercet", "Előre 10 másodpercet", "Lejátszás vagy szünet", "A hanganyag átirata", "Nincs elérhető átirat.", "A műalkotás 3D-modellje"],
  tr: ["Dil", "Bilgi", "Metni göster", "Altyazıları göster", "Ses konumu", "Oynatma hızı", "10 saniye geri", "10 saniye ileri", "Oynat veya duraklat", "Sesin metni", "Metin mevcut değil.", "Eserin 3B modeli"],
};
// About translating on the visitor's device: what it is called, while it works, once it is there, and when it fails.
const AUTO_KEYS = ["automatic", "translating", "mayBeWrong", "notTranslated"];
const AUTO_LABELS = {
  en: ["Automatic translation", "Translating…", "Automatic translation: it may contain mistakes.", "The translation did not work."],
  it: ["Traduzione automatica", "Traduzione in corso…", "Traduzione automatica: può contenere errori.", "La traduzione non è riuscita."],
  fr: ["Traduction automatique", "Traduction en cours…", "Traduction automatique : elle peut contenir des erreurs.", "La traduction a échoué."],
  de: ["Automatische Übersetzung", "Wird übersetzt…", "Automatische Übersetzung: Sie kann Fehler enthalten.", "Die Übersetzung hat nicht geklappt."],
  es: ["Traducción automática", "Traduciendo…", "Traducción automática: puede contener errores.", "La traducción ha fallado."],
  pt: ["Tradução automática", "Traduzindo…", "Tradução automática: pode conter erros.", "A tradução falhou."],
  ru: ["Автоматический перевод", "Перевод…", "Автоматический перевод: возможны ошибки.", "Не удалось перевести."],
  zh: ["自动翻译", "正在翻译…", "自动翻译：可能有错误。", "翻译失败。"],
  ja: ["自動翻訳", "翻訳中…", "自動翻訳：誤りを含むことがあります。", "翻訳できませんでした。"],
  ko: ["자동 번역", "번역 중…", "자동 번역: 오류가 있을 수 있습니다.", "번역하지 못했습니다."],
  nl: ["Automatische vertaling", "Bezig met vertalen…", "Automatische vertaling: kan fouten bevatten.", "De vertaling is niet gelukt."],
  pl: ["Tłumaczenie automatyczne", "Tłumaczenie…", "Tłumaczenie automatyczne: może zawierać błędy.", "Tłumaczenie nie powiodło się."],
  uk: ["Автоматичний переклад", "Переклад…", "Автоматичний переклад: можливі помилки.", "Не вдалося перекласти."],
  ro: ["Traducere automată", "Se traduce…", "Traducere automată: poate conține greșeli.", "Traducerea nu a reușit."],
  cs: ["Automatický překlad", "Překládá se…", "Automatický překlad: může obsahovat chyby.", "Překlad se nezdařil."],
  el: ["Αυτόματη μετάφραση", "Μετάφραση…", "Αυτόματη μετάφραση: μπορεί να περιέχει λάθη.", "Η μετάφραση απέτυχε."],
  sv: ["Automatisk översättning", "Översätter…", "Automatisk översättning: den kan innehålla fel.", "Översättningen misslyckades."],
  da: ["Automatisk oversættelse", "Oversætter…", "Automatisk oversættelse: den kan indeholde fejl.", "Oversættelsen mislykkedes."],
  fi: ["Automaattinen käännös", "Käännetään…", "Automaattinen käännös: siinä voi olla virheitä.", "Kääntäminen ei onnistunut."],
  hu: ["Automatikus fordítás", "Fordítás…", "Automatikus fordítás: hibákat tartalmazhat.", "A fordítás nem sikerült."],
  tr: ["Otomatik çeviri", "Çevriliyor…", "Otomatik çeviri: hatalar içerebilir.", "Çeviri başarısız oldu."],
};
export function labelsFor(lang) {
  const base = String(lang || "").toLowerCase().split(/[-_]/)[0];
  const words = Object.hasOwn(LABELS, base) ? LABELS[base] : LABELS.en;
  const auto = AUTO_LABELS[Object.hasOwn(AUTO_LABELS, base) ? base : "en"];
  return Object.fromEntries([...LABEL_KEYS.map((key, i) => [key, words[i]]), ...AUTO_KEYS.map((key, i) => [key, auto[i]])]);
}
