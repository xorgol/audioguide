// Sound files of all kinds: reading them, and turning recordings into MP3, which is small and plays everywhere.

const RATE = 44100, KBPS = 96; // one channel: plenty for a voice

// AIFF is WAV with its bytes the other way round. Few browsers read it, so it is rewritten. Null if it is compressed.
export function aiffToWav(buffer) {
  const v = new DataView(buffer), bytes = new Uint8Array(buffer);
  const name = (at) => String.fromCharCode(...bytes.subarray(at, at + 4));
  let common = null, sound = null;
  for (let at = 12; at + 8 <= bytes.length;) {
    const id = name(at), size = v.getUint32(at + 4), body = at + 8;
    if (id === 'COMM') {
      const exponent = v.getUint16(body + 8) & 0x7fff, rate = v.getUint32(body + 10) * 2 ** (exponent - 16383 - 31); // an 80-bit number
      common = { channels: v.getUint16(body), bits: v.getUint16(body + 6), rate: Math.round(rate), kind: name(8) === 'AIFC' ? name(body + 18) : 'NONE' };
    } else if (id === 'SSND') sound = { from: body + 8 + v.getUint32(body), to: Math.min(bytes.length, body + size) };
    at = body + size + (size % 2);
  }
  if (!common || !sound || !/^(NONE|none|twos|sowt|in24|in32|fl32|FL32|fl64|FL64)$/.test(common.kind)) return null;
  const { channels, rate, kind } = common, width = Math.ceil(common.bits / 8), length = Math.floor((sound.to - sound.from) / width) * width;
  const out = new Uint8Array(44 + length), o = new DataView(out.buffer), text = (at, s) => [...s].forEach((c, i) => { out[at + i] = c.charCodeAt(0); });
  text(0, 'RIFF'); o.setUint32(4, 36 + length, true); text(8, 'WAVEfmt '); o.setUint32(16, 16, true);
  o.setUint16(20, /^fl/i.test(kind) ? 3 : 1, true); o.setUint16(22, channels, true); o.setUint32(24, rate, true);
  o.setUint32(28, rate * channels * width, true); o.setUint16(32, channels * width, true); o.setUint16(34, width * 8, true);
  text(36, 'data'); o.setUint32(40, length, true);
  for (let i = 0; i < length; i += width) {
    for (let k = 0; k < width; k++) out[44 + i + k] = bytes[sound.from + i + (kind === 'sowt' ? k : width - 1 - k)];
    if (width === 1) out[44 + i] ^= 0x80; // WAV has no negative numbers in 8 bits
  }
  return out.buffer;
}

// The sound of a file in one channel: { mono, rate }. Throws when this browser cannot read it.
export async function readSound(blob) {
  let data = await blob.arrayBuffer();
  const head = String.fromCharCode(...new Uint8Array(data.slice(0, 12)));
  if (/^FORM[^]{4}AIF[FC]/.test(head)) data = aiffToWav(data) || data;
  const sound = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(data);
  const all = Array.from({ length: sound.numberOfChannels }, (_, c) => sound.getChannelData(c));
  if (all.length === 1) return { mono: all[0], rate: sound.sampleRate };
  const mono = new Float32Array(sound.length);
  for (let i = 0; i < mono.length; i++) { let sum = 0; for (const one of all) sum += one[i]; mono[i] = sum / all.length; }
  return { mono, rate: sound.sampleRate };
}

export async function toMp3({ mono, rate }) {
  const { Mp3Encoder } = await import('./lame/lamejs.js?v=1.2.7');
  const encoder = new Mp3Encoder(1, rate, KBPS), out = [], block = 1152;
  let pause = performance.now() + 40;
  for (let at = 0; at < mono.length; at += block) {
    const some = new Int16Array(Math.min(block, mono.length - at));
    for (let i = 0; i < some.length; i++) { const s = Math.max(-1, Math.min(1, mono[at + i])); some[i] = s < 0 ? s * 0x8000 : s * 0x7fff; }
    out.push(encoder.encodeBuffer(some));
    if (performance.now() > pause) { await new Promise((r) => setTimeout(r)); pause = performance.now() + 40; } // the page keeps answering
  }
  out.push(encoder.flush());
  return new Blob(out, { type: 'audio/mpeg' });
}

// MP3 stays as it is, and so does AAC of a normal size. Everything else (large, or not for every browser) is converted.
export const playsEverywhere = (name, size, seconds) => /\.mp3$/i.test(name) || (/\.(m4a|aac)$/i.test(name) && size < seconds * 24000);
