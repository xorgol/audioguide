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
    this.audio = new Audio(resolveSource(audio.src) || "");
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
          .em-seek{width:100%;accent-color:var(--em-theme);cursor:pointer;margin:0;height:6px}
          .em-row{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
          .em-meta{min-width:0;flex:1 1 120px}
          .em-artist{font-size:.75rem;color:#555;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
          .em-title{font-size:.95rem;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
          .em-controls{display:flex;align-items:center;gap:6px}
          .em-btn{background:transparent;border:1px solid #d4d4d8;color:#333;border-radius:999px;min-width:34px;height:34px;padding:0 8px;cursor:pointer;font-size:.78rem;font-weight:700;display:inline-flex;align-items:center;justify-content:center}
          .em-btn:hover{background:#f4f4f5}
          .em-play{background:var(--em-theme);border-color:var(--em-theme);color:#fff;width:38px;height:38px;font-size:.95rem}
          .em-play:hover{opacity:.9;background:var(--em-theme)}
          .em-time{font-size:.78rem;font-family:ui-monospace,monospace;color:#555;white-space:nowrap}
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
    const syncTime = () => {
      const dur = this.duration;
      const cur = this.currentTime;
      if (!this._seeking && dur > 0) {
        this._seekEl.max = dur;
        this._seekEl.value = cur;
      }
      this._timeEl.textContent = `${this._fmt(cur)} / ${this._fmt(dur)}`;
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
      this._timeEl.textContent = `${this._fmt(parseFloat(this._seekEl.value))} / ${this._fmt(this.duration)}`;
    };
    this._seekEl.onchange = () => {
      this._seeking = false;
      this.seek(parseFloat(this._seekEl.value));
    };
  }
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
    // Safari only plays an audio element later on if it was started once during a tap or key press.
    ["click", "keydown"].forEach((ev) => document.addEventListener(ev, () => this._unlock(), true));
  }

  _unlock() {
    this._elements.forEach((el) => {
      if (this._unlocked.has(el) || !el.paused) return;
      this._unlocked.add(el);
      el.muted = true;
      const done = () => { if (!this._playing.has(el)) el.pause(); el.muted = false; };
      el.play().then(done, done);
    });
  }

  // Call regularly with the extra tracks (everything but the main narration).
  sync(tracks, time, isPaused) {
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
      el.volume = tr.volume ?? 1;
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
    if (!next.done) this._speak(tr, next);
  }

  _speak(tr, state) {
    const synth = window.speechSynthesis;
    const from = state.pos;
    const u = new SpeechSynthesisUtterance(tr.ttsText.slice(from));
    u.rate = Math.min(10, (tr.rate || 1) * this.player.audio.playbackRate);
    u.lang = tr.lang || this._defaultLang() || "it-IT";
    u.volume = tr.volume ?? 1;
    const voice = tr.voiceURI && synth.getVoices().find((v) => v.voiceURI === tr.voiceURI);
    if (voice) u.voice = voice;
    const isCurrent = () => this._current && this._current.utterance === u;
    u.onboundary = (e) => { if (isCurrent()) { state.pos = from + e.charIndex; state.heard = true; } };
    u.onend = u.onerror = () => { if (isCurrent()) { state.done = true; this._current = null; } };
    synth.cancel();
    this._current = { track: tr, utterance: u };
    synth.speak(u);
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

// Zoom in with x, y (percent) in the middle, but never past the edge of the picture.
export function focusView({ x, y, zoom }, stage, box) {
  const shift = (at, size, room) => {
    const full = size * zoom;
    const most = full > room ? ((full - room) / (2 * full)) * 100 : 0;
    return Math.max(-most, Math.min(most, 50 - at));
  };
  // translate() runs before scale(), so the offset is already multiplied by the zoom.
  return `scale(${zoom}) translate(${shift(x, stage.clientWidth, box.clientWidth)}%, ${shift(y, stage.clientHeight, box.clientHeight)}%)`;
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
