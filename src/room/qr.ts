/**
 * A QR code for a room link. The Mac must not draw it (it would see the key) and Nunchi has no runtime dependencies, so
 * this is the small part of ISO/IEC 18004 a room link needs: bytes, error correction level M, versions 7 to 10.
 */

type Bit = 0 | 1;
/** Rows of modules; 1 is dark. */
export type QrMatrix = readonly (readonly Bit[])[];

interface Version {
  readonly version: number;
  readonly eccPerBlock: number;
  /** Data bytes of each block. */
  readonly blocks: readonly number[];
  /** Centres of the alignment patterns, on both axes. */
  readonly align: readonly number[];
}

const VERSIONS: readonly Version[] = [
  { version: 7, eccPerBlock: 18, blocks: [31, 31, 31, 31], align: [6, 22, 38] },
  { version: 8, eccPerBlock: 22, blocks: [38, 38, 39, 39], align: [6, 24, 42] },
  { version: 9, eccPerBlock: 22, blocks: [36, 36, 36, 37, 37], align: [6, 26, 46] },
  { version: 10, eccPerBlock: 26, blocks: [43, 43, 43, 43, 44], align: [6, 28, 50] },
];

const MASKS: readonly ((row: number, col: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

const sum = (numbers: readonly number[]) => numbers.reduce((a, b) => a + b, 0);
const countBits = (version: number) => (version < 10 ? 8 : 16);

/** The code with the easiest mask to scan, or null when the text is too long (over 213 bytes). */
export function qrCode(text: string): QrMatrix | null {
  const bytes = new TextEncoder().encode(text);
  const version = VERSIONS.find((v) => 4 + countBits(v.version) + bytes.length * 8 <= sum(v.blocks) * 8);
  if (!version) return null;
  const codewords = interleave(version, dataCodewords(version, bytes));
  const candidates = MASKS.map((_mask, i) => draw(version, codewords, i));
  return candidates.reduce((best, next) => (penalty(next) < penalty(best) ? next : best));
}

function dataCodewords({ version, blocks }: Version, bytes: Uint8Array): number[] {
  const bits: Bit[] = [];
  const push = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i -= 1) bits.push(((value >> i) & 1) as Bit);
  };
  push(0b0100, 4); // byte mode
  push(bytes.length, countBits(version));
  bytes.forEach((byte) => push(byte, 8));
  const capacity = sum(blocks) * 8;
  push(0, Math.min(4, capacity - bits.length));
  push(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0; bits.length < capacity; pad += 1) push(pad % 2 === 0 ? 0xec : 0x11, 8);
  return Array.from({ length: bits.length / 8 }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8).join(''), 2));
}

/** Splits the data into blocks, adds error correction to each, and mixes them so one stain harms every block a little. */
function interleave({ blocks, eccPerBlock }: Version, data: readonly number[]): number[] {
  const starts = blocks.map((_, i) => sum(blocks.slice(0, i)));
  const dataBlocks = blocks.map((length, i) => data.slice(starts[i]!, starts[i]! + length));
  const eccBlocks = dataBlocks.map((block) => errorCorrection(block, eccPerBlock));
  return [...columns(dataBlocks), ...columns(eccBlocks)];
}

const columns = (rows: readonly (readonly number[])[]): number[] =>
  Array.from({ length: Math.max(...rows.map((r) => r.length)) }, (_, i) => rows.flatMap((row) => row[i] ?? [])).flat();

/** The Reed-Solomon remainder over GF(256) with the QR polynomial 0x11d. */
function errorCorrection(data: readonly number[], length: number): number[] {
  let generator = [1];
  for (let i = 0, root = 1; i < length; i += 1, root = multiply(root, 2)) {
    const next = [...generator, 0];
    generator.forEach((g, j) => (next[j + 1]! ^= multiply(g, root)));
    generator = next;
  }
  const rest = [...data, ...Array<number>(length).fill(0)];
  data.forEach((_, i) => {
    const factor = rest[i]!;
    generator.forEach((g, j) => (rest[i + j]! ^= multiply(g, factor)));
  });
  return rest.slice(data.length);
}

function multiply(a: number, b: number): number {
  let product = 0;
  for (let i = 7; i >= 0; i -= 1) {
    product = (product << 1) ^ (product & 0x80 ? 0x11d : 0);
    if ((b >> i) & 1) product ^= a;
  }
  return product;
}

function draw(version: Version, codewords: readonly number[], mask: number): QrMatrix {
  const size = 17 + 4 * version.version;
  const grid: (Bit | null)[][] = Array.from({ length: size }, () => Array<Bit | null>(size).fill(null));
  const set = (row: number, col: number, dark: boolean | number) => (grid[row]![col] = dark ? 1 : 0);
  drawPatterns(version, size, set, (row, col) => grid[row]![col] !== null);
  drawFormat(size, mask, set);
  drawVersion(version.version, size, set);

  let bit = 0;
  for (const [row, col] of dataPath(size)) {
    if (grid[row]![col] !== null) continue;
    const dark = ((codewords[bit >> 3] ?? 0) >> (7 - (bit & 7))) & 1;
    set(row, col, dark ^ Number(MASKS[mask]!(row, col)));
    bit += 1;
  }
  return grid as Bit[][];
}

type SetModule = (row: number, col: number, dark: boolean | number) => void;

/** Three finders in the corners, the dotted timing lines between them, and the small alignment squares. */
function drawPatterns(version: Version, size: number, set: SetModule, taken: (row: number, col: number) => boolean): void {
  for (const [top, left] of [[0, 0], [0, size - 7], [size - 7, 0]] as const) {
    for (let r = -1; r <= 7; r += 1) {
      for (let c = -1; c <= 7; c += 1) {
        const [row, col] = [top + r, left + c];
        if (row < 0 || col < 0 || row >= size || col >= size) continue;
        const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
        set(row, col, ring !== 2 && ring !== 4);
      }
    }
  }
  for (const row of version.align) {
    for (const col of version.align) {
      if (taken(row, col)) continue; // a finder is there
      for (let r = -2; r <= 2; r += 1) for (let c = -2; c <= 2; c += 1) set(row + r, col + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
    }
  }
  for (let i = 8; i < size - 8; i += 1) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
}

/** Level M and the mask, twice, with their own error correction. */
function drawFormat(size: number, mask: number, set: SetModule): void {
  const bits = withRemainder(mask, 10, 0x537) ^ 0x5412;
  const bit = (i: number) => (bits >> i) & 1;
  for (let i = 0; i < 15; i += 1) {
    if (i < 8) set(8, size - 1 - i, bit(i));
    else set(size - 15 + i, 8, bit(i));
    if (i < 6) set(i, 8, bit(i));
    else if (i < 8) set(i + 1, 8, bit(i));
    else if (i === 8) set(8, 7, bit(i));
    else set(8, 14 - i, bit(i));
  }
  set(size - 8, 8, 1);
}

function drawVersion(version: number, size: number, set: SetModule): void {
  const bits = withRemainder(version, 12, 0x1f25);
  for (let i = 0; i < 18; i += 1) {
    const [near, far] = [Math.floor(i / 3), size - 11 + (i % 3)];
    set(near, far, (bits >> i) & 1);
    set(far, near, (bits >> i) & 1);
  }
}

/** `value` followed by its remainder of `length` bits. */
function withRemainder(value: number, length: number, polynomial: number): number {
  let rest = value << length;
  for (let bit = 31 - length; bit >= 0; bit -= 1) if ((rest >> (bit + length)) & 1) rest ^= polynomial << bit;
  return (value << length) | rest;
}

/** Two columns at a time from the right edge, up and down in turn, skipping the timing column. */
function* dataPath(size: number): Generator<[number, number]> {
  let up = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right = 5;
    for (let i = 0; i < size; i += 1) {
      const row = up ? size - 1 - i : i;
      yield [row, right];
      yield [row, right - 1];
    }
    up = !up;
  }
}

/** How hard a pattern is to scan: long runs, solid squares, finder look-alikes, and too dark or too light overall. */
function penalty(matrix: QrMatrix): number {
  const size = matrix.length;
  const turned = matrix.map((_, col) => matrix.map((row) => row[col]!));
  let score = 0;
  for (const line of [...matrix, ...turned].map((bits) => bits.join(''))) {
    for (const run of line.match(/0{5,}|1{5,}/gu) ?? []) score += run.length - 2;
    for (let i = 0; i + 11 <= size; i += 1) if (/^(?:10111010000|00001011101)/u.test(line.slice(i, i + 11))) score += 40;
  }
  for (let r = 1; r < size; r += 1) {
    for (let c = 1; c < size; c += 1) {
      const square = matrix[r]![c]! + matrix[r - 1]![c]! + matrix[r]![c - 1]! + matrix[r - 1]![c - 1]!;
      if (square % 4 === 0) score += 3;
    }
  }
  const dark = sum(matrix.map((row) => sum(row)));
  return score + 10 * Math.floor(Math.abs((dark * 20) / (size * size) - 10));
}
