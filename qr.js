// QR codes for web addresses: bytes, error correction level M, versions 1 to 10 (up to 213 bytes).
const ECC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26]; // error correction bytes per block, by version
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];

const rawModules = (v) => {
  let n = (16 * v + 128) * v + 64;
  if (v >= 2) { const a = Math.floor(v / 7) + 2; n -= (25 * a - 10) * a - 55; if (v >= 7) n -= 36; }
  return n;
};
const dataBytes = (v) => Math.floor(rawModules(v) / 8) - ECC[v] * BLOCKS[v];

const multiply = (x, y) => {
  let z = 0;
  for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; }
  return z;
};
function divisor(degree) {
  const out = new Array(degree - 1).fill(0).concat(1);
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) { out[j] = multiply(out[j], root); if (j + 1 < degree) out[j] ^= out[j + 1]; }
    root = multiply(root, 2);
  }
  return out;
}
function remainder(data, div) {
  const out = div.map(() => 0);
  for (const b of data) { const f = b ^ out.shift(); out.push(0); div.forEach((c, i) => { out[i] ^= multiply(c, f); }); }
  return out;
}

const MASKS = [(x, y) => (x + y) % 2, (x, y) => y % 2, (x) => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2,
  (x, y) => ((x * y) % 2) + ((x * y) % 3), (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2];

// The code as rows of true (dark) and false.
export function qrMatrix(text) {
  const bytes = [...new TextEncoder().encode(text)];
  let v = 1;
  const lengthBits = () => (v < 10 ? 8 : 16);
  while (v <= 10 && 4 + lengthBits() + bytes.length * 8 > dataBytes(v) * 8) v++;
  if (v > 10) throw new Error("This address is too long for a QR code.");

  // The data, padded, in blocks with their error correction, interleaved.
  let bits = "0100" + bytes.length.toString(2).padStart(lengthBits(), "0") + bytes.map((b) => b.toString(2).padStart(8, "0")).join("");
  const capacity = dataBytes(v) * 8;
  bits += "0".repeat(Math.min(4, capacity - bits.length));
  bits += "0".repeat((8 - (bits.length % 8)) % 8);
  const data = bits.match(/.{8}/g).map((b) => parseInt(b, 2));
  for (let pad = 0xec; data.length < dataBytes(v); pad ^= 0xec ^ 0x11) data.push(pad);
  const total = Math.floor(rawModules(v) / 8), n = BLOCKS[v], shortBlocks = n - (total % n), shortLength = Math.floor(total / n) - ECC[v];
  const div = divisor(ECC[v]), blocks = [];
  for (let i = 0, k = 0; i < n; i++) {
    const part = data.slice(k, (k += shortLength + (i < shortBlocks ? 0 : 1)));
    blocks.push([part, remainder(part, div)]);
  }
  const all = [];
  for (const which of [0, 1]) for (let i = 0; i <= Math.max(shortLength, ECC[v]); i++) for (const b of blocks) if (i < b[which].length) all.push(b[which][i]);

  // The fixed patterns.
  const size = v * 4 + 17, grid = Array.from({ length: size }, () => new Array(size).fill(false)), fixed = grid.map((r) => r.slice());
  const set = (x, y, dark) => { if (x < 0 || y < 0 || x >= size || y >= size) return; grid[y][x] = !!dark; fixed[y][x] = true; };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]])
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)); set(cx + dx, cy + dy, d !== 2 && d !== 4); }
  if (v > 1) {
    const count = Math.floor(v / 7) + 2, step = Math.ceil((v * 4 + 4) / (count * 2 - 2)) * 2, at = [6];
    for (let p = size - 7; at.length < count; p -= step) at.splice(1, 0, p);
    at.forEach((cy, i) => at.forEach((cx, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === count - 1) || (i === count - 1 && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }));
  }
  const format = (mask) => { // level M is 00
    let rem = mask;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const f = ((mask << 10) | rem) ^ 0x5412, bit = (i) => (f >>> i) & 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  };
  format(0);
  if (v >= 7) {
    let rem = v;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const info = (v << 12) | rem;
    for (let i = 0; i < 18; i++) { const a = size - 11 + (i % 3), b = Math.floor(i / 3); set(a, b, (info >>> i) & 1); set(b, a, (info >>> i) & 1); }
  }

  // The data goes up and down in columns two wide, from the right.
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let k = 0; k < size; k++) for (let j = 0; j < 2; j++) {
      const x = right - j, y = (right + 1) & 2 ? k : size - 1 - k;
      if (!fixed[y][x] && i < all.length * 8) { grid[y][x] = !!((all[i >>> 3] >>> (7 - (i & 7))) & 1); i++; }
    }
  }
  const apply = (m) => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && MASKS[m](x, y) === 0) grid[y][x] = !grid[y][x]; };
  let best = 0, lowest = Infinity;
  for (let m = 0; m < 8; m++) { apply(m); format(m); const p = penalty(grid); if (p < lowest) { lowest = p; best = m; } apply(m); }
  apply(best); format(best);
  return grid;
}

// How hard a pattern is to scan: long runs, squares, shapes like the corner marks, and too much of one colour.
function penalty(grid) {
  const size = grid.length, columns = grid.map((_, x) => grid.map((r) => r[x]));
  let p = 0, dark = 0;
  for (const line of [...grid, ...columns]) {
    const s = line.map((c) => (c ? "1" : "0")).join("");
    for (const run of s.match(/0{5,}|1{5,}/g) || []) p += run.length - 2;
    for (const mark of ["10111010000", "00001011101"]) for (let at = s.indexOf(mark); at >= 0; at = s.indexOf(mark, at + 1)) p += 40;
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (grid[y][x]) dark++;
    if (x && y && grid[y][x] === grid[y - 1][x] && grid[y][x] === grid[y][x - 1] && grid[y][x] === grid[y - 1][x - 1]) p += 3;
  }
  return p + Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10;
}

// With the four modules of white space that scanners need around it.
export function qrSvg(text) {
  const grid = qrMatrix(text), side = grid.length + 8;
  const path = grid.map((row, y) => row.map((dark, x) => (dark ? `M${x + 4} ${y + 4}h1v1h-1z` : "")).join("")).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${side}v${side}H0z"/><path d="${path}"/></svg>`;
}
