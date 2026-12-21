import jsQR from 'jsqr';
import { describe, expect, it } from 'vitest';
import { roomLink } from './link';
import { qrCode, type QrMatrix } from './qr';
import { newSecret } from './seal';

const SCALE = 3;

/** The code as a camera would see it: black on white, with a white border. */
function scan(matrix: QrMatrix): string | undefined {
  const size = (matrix.length + 8) * SCALE;
  const pixels = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const module = matrix[Math.floor(y / SCALE) - 4]?.[Math.floor(x / SCALE) - 4];
      if (module) pixels.fill(0, (y * size + x) * 4, (y * size + x) * 4 + 3);
    }
  }
  return jsQR(pixels, size, size)?.data;
}

const text = (length: number) =>
  `https://nunchi-app.github.io/nunchi/#join=abc.trycloudflare.com&key=${'aZ09_-'.repeat(40)}`.slice(0, length);

async function digest(matrix: QrMatrix): Promise<string> {
  const bytes = new TextEncoder().encode(matrix.map((row) => row.join('')).join('\n'));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...hash.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

describe('qrCode', () => {
  it.each([1, 60, 122, 123, 152, 153, 180, 181, 213])('can be scanned with %i characters', (length) => {
    expect(scan(qrCode(text(length))!)).toBe(text(length));
  });

  // Digests of the matrices the Python library `qrcode` 8 makes for the same text, version, level and mask.
  it.each([
    [60, 7, '674438b4f8420b6e'],
    [122, 7, 'c026149a3fdd31cd'],
    [152, 8, '47a16fc401b7591a'],
    [180, 9, '605bec49c08d52d3'],
    [213, 10, 'd34ab14994e133d3'],
  ])('is module for module what another encoder makes: %i characters, version %i', async (length, version, expected) => {
    const matrix = qrCode(text(length))!;
    expect(matrix.length).toBe(17 + 4 * version);
    expect(await digest(matrix)).toBe(expected);
  });

  it('fits every real room link and carries Korean text', () => {
    const relay = 'wss://quite-long-random-tunnel-name-of-four-words.trycloudflare.com';
    const url = roomLink('https://nunchi-app.github.io/nunchi/', { relay, secret: newSecret(), lang: 'ko' });
    expect(scan(qrCode(url)!)).toBe(url);
    expect(scan(qrCode('눈치 있게 말해요')!)).toBe('눈치 있게 말해요');
  });

  it('is null for a text that does not fit', () => expect(qrCode('x'.repeat(214))).toBeNull());
});
