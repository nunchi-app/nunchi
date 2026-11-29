import { describe, expect, it } from 'vitest';
import { parsePairingLink } from './pairing';

const url = 'wss://abc-def.trycloudflare.com';
const link = `https://nunchi-app.github.io/nunchi/#ears=${encodeURIComponent(url)}&token=Tok_en-1`;

describe('parsePairingLink', () => {
  it.each([link, `#ears=${encodeURIComponent(url)}&token=Tok_en-1`, `  ears=${url}&token=Tok_en-1 `])(
    'reads the address and token from %s',
    (text) => expect(parsePairingLink(text)).toEqual({ url, token: 'Tok_en-1' }),
  );

  it.each([
    `#ears=${encodeURIComponent('ws://192.168.1.4:8765')}&token=t`,
    `#ears=${encodeURIComponent(url)}&token=bad token`,
    `#ears=${encodeURIComponent(url)}`,
    'hello',
    '',
  ])('refuses %s', (text) => expect(parsePairingLink(text)).toBeNull());
});
