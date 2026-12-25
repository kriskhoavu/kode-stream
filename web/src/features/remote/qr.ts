// A QR code drawn in the browser, so a pairing link reaches no other server. Byte mode, error correction level M,
// versions 1 to 9: enough for a pairing link, which is about a hundred characters.

interface Version {
  /** Error correction codewords in each block. */
  ec: number;
  /** Data codewords of each block, in order. */
  blocks: number[];
  /** Centres of the alignment patterns. */
  align: number[];
}

const versions: Version[] = [
  { ec: 10, blocks: [16], align: [] },
  { ec: 16, blocks: [28], align: [6, 18] },
  { ec: 26, blocks: [44], align: [6, 22] },
  { ec: 18, blocks: [32, 32], align: [6, 26] },
  { ec: 24, blocks: [43, 43], align: [6, 30] },
  { ec: 16, blocks: [27, 27, 27, 27], align: [6, 34] },
  { ec: 18, blocks: [31, 31, 31, 31], align: [6, 22, 38] },
  { ec: 22, blocks: [38, 38, 39, 39], align: [6, 24, 42] },
  { ec: 22, blocks: [36, 36, 36, 37, 37], align: [6, 26, 46] }
];

/** The most bytes one code holds. */
export const qrMaxBytes = dataCodewords(versions[versions.length - 1]) - 2;

function dataCodewords(version: Version): number {
  return version.blocks.reduce((sum, size) => sum + size, 0);
}

/** The modules of the code for text, row by row, true for dark. It throws when the text does not fit. */
export function qrMatrix(text: string): boolean[][] {
  const bytes = Array.from(new TextEncoder().encode(text));
  const index = versions.findIndex((candidate) => bytes.length <= dataCodewords(candidate) - 2);
  if (index < 0) throw new Error('The text is too long for a QR code.');
  const version = versions[index];
  const number = index + 1;
  const size = 17 + 4 * number;
  const codewords = interleave(dataBytes(bytes, dataCodewords(version)), version);

  const modules = grid(size);
  const reserved = grid(size);
  const set = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    modules[y][x] = dark;
    reserved[y][x] = true;
  };

  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const distance = Math.max(Math.abs(dx), Math.abs(dy));
        set(cx + dx, cy + dy, distance !== 2 && distance !== 4);
      }
    }
  }
  const last = version.align.length - 1;
  version.align.forEach((cx, i) => version.align.forEach((cy, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }));
  drawFormat(set, size, 0);
  if (number >= 7) drawVersion(set, size, number);

  let bit = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? size - 1 - step : step;
        if (reserved[y][x] || bit >= codewords.length * 8) continue;
        modules[y][x] = ((codewords[bit >>> 3] >>> (7 - (bit & 7))) & 1) === 1;
        bit++;
      }
    }
  }

  let best = 0;
  let lowest = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    applyMask(modules, reserved, mask);
    drawFormat(set, size, mask);
    const score = penalty(modules);
    if (score < lowest) {
      lowest = score;
      best = mask;
    }
    applyMask(modules, reserved, mask);
  }
  applyMask(modules, reserved, best);
  drawFormat(set, size, best);
  return modules;
}

/** The SVG path of the dark modules, one unit a module, inside a quiet zone of four. */
export function qrPath(modules: boolean[][]): { path: string; size: number } {
  const quiet = 4;
  const parts: string[] = [];
  modules.forEach((row, y) => row.forEach((dark, x) => {
    if (dark) parts.push(`M${x + quiet},${y + quiet}h1v1h-1z`);
  }));
  return { path: parts.join(''), size: modules.length + quiet * 2 };
}

function grid(size: number): boolean[][] {
  return Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
}

// The mode, the length and the bytes, closed and padded to the version's data capacity.
function dataBytes(bytes: number[], capacity: number): number[] {
  const bits: number[] = [];
  const push = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, 8);
  bytes.forEach((value) => push(value, 8));
  push(0, Math.min(4, capacity * 8 - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const out: number[] = [];
  for (let i = 0; i < bits.length; i += 8) out.push(bits.slice(i, i + 8).reduce((value, next) => (value << 1) | next, 0));
  for (let pad = 0xec; out.length < capacity; pad ^= 0xec ^ 0x11) out.push(pad);
  return out;
}

// Each block gets its error correction, then the blocks are read column by column.
function interleave(data: number[], version: Version): number[] {
  const divisor = rsDivisor(version.ec);
  let offset = 0;
  const blocks = version.blocks.map((length) => {
    const block = data.slice(offset, offset + length);
    offset += length;
    return { block, ec: rsRemainder(block, divisor) };
  });
  const out: number[] = [];
  const longest = Math.max(...version.blocks);
  for (let i = 0; i < longest; i++) blocks.forEach(({ block }) => { if (i < block.length) out.push(block[i]); });
  for (let i = 0; i < version.ec; i++) blocks.forEach(({ ec }) => out.push(ec[i]));
  return out;
}

function gfMultiply(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function rsDivisor(degree: number): number[] {
  const result = new Array<number>(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMultiply(result[j], root);
      if (j + 1 < degree) result[j] ^= result[j + 1];
    }
    root = gfMultiply(root, 2);
  }
  return result;
}

function rsRemainder(data: number[], divisor: number[]): number[] {
  const result = new Array<number>(divisor.length).fill(0);
  for (const value of data) {
    const factor = value ^ (result.shift() as number);
    result.push(0);
    divisor.forEach((coefficient, i) => { result[i] ^= gfMultiply(coefficient, factor); });
  }
  return result;
}

type Setter = (x: number, y: number, dark: boolean) => void;

// Level M is 00, so the five data bits are the mask alone.
function drawFormat(set: Setter, size: number, mask: number) {
  let remainder = mask;
  for (let i = 0; i < 10; i++) remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
  const bits = ((mask << 10) | remainder) ^ 0x5412;
  const at = (i: number) => ((bits >>> i) & 1) === 1;
  for (let i = 0; i <= 5; i++) set(8, i, at(i));
  set(8, 7, at(6));
  set(8, 8, at(7));
  set(7, 8, at(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, at(i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, at(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, at(i));
  set(8, size - 8, true);
}

function drawVersion(set: Setter, size: number, version: number) {
  let remainder = version;
  for (let i = 0; i < 12; i++) remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25);
  const bits = (version << 12) | remainder;
  for (let i = 0; i < 18; i++) {
    const dark = ((bits >>> i) & 1) === 1;
    const a = size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    set(a, b, dark);
    set(b, a, dark);
  }
}

function applyMask(modules: boolean[][], reserved: boolean[][], mask: number) {
  const invert: ((x: number, y: number) => boolean)[] = [
    (x, y) => (x + y) % 2 === 0,
    (_x, y) => y % 2 === 0,
    (x) => x % 3 === 0,
    (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
    (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
    (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0
  ];
  modules.forEach((row, y) => row.forEach((_, x) => {
    if (!reserved[y][x] && invert[mask](x, y)) row[x] = !row[x];
  }));
}

// The four rules that rank a mask: long runs, blocks, finder look-alikes and the share of dark modules.
function penalty(modules: boolean[][]): number {
  const size = modules.length;
  const lines = [
    ...modules.map((row) => row.map((dark) => (dark ? '1' : '0')).join('')),
    ...modules.map((_, x) => modules.map((row) => (row[x] ? '1' : '0')).join(''))
  ];
  let score = 0;
  for (const line of lines) {
    for (const run of line.match(/0{5,}|1{5,}/g) ?? []) score += run.length - 2;
    for (let i = 0; i + 11 <= size; i++) {
      const window = line.slice(i, i + 11);
      if (window === '10111010000' || window === '00001011101') score += 40;
    }
  }
  let dark = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (modules[y][x]) dark++;
      if (x + 1 < size && y + 1 < size && modules[y][x] === modules[y][x + 1] && modules[y][x] === modules[y + 1][x] && modules[y][x] === modules[y + 1][x + 1]) score += 3;
    }
  }
  return score + Math.floor(Math.abs((dark * 20) / (size * size) - 10)) * 10;
}
