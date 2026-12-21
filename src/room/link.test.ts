// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { forgetRoomLink, isRoomHash, parseRoomLink, roomLink, takeRoomLink } from './link';

const SECRET = 'k'.repeat(43);
const link = { relay: 'wss://abc-def.trycloudflare.com', secret: SECRET, lang: 'ko' };
const HASH = `#join=abc-def.trycloudflare.com&key=${SECRET}&lang=ko`;

beforeEach(() => {
  sessionStorage.clear();
  history.replaceState(null, '', '/');
});

describe('room links', () => {
  it('puts everything after the #, and reads it back', () => {
    const url = roomLink('https://nunchi-app.github.io/nunchi/', link);
    expect(url).toBe(`https://nunchi-app.github.io/nunchi/${HASH}`);
    expect(parseRoomLink(new URL(url).hash)).toEqual(link);
  });

  it('keeps a relay behind a port or a path', () => {
    const relay = 'wss://mac.example:8443/ears';
    expect(parseRoomLink(new URL(roomLink('https://x.example/', { ...link, relay })).hash)?.relay).toBe(relay);
  });

  it.each([
    ['nothing', ''],
    ['a pairing link', '#ears=wss://abc.example&token=tok'],
    ['a short key', `#join=abc.example&key=short&lang=ko`],
    ['an unknown language', `#join=abc.example&key=${SECRET}&lang=xx`],
    ['a relay with a password', `#join=me:pw@abc.example&key=${SECRET}&lang=ko`],
    ['no relay', `#key=${SECRET}&lang=ko`],
  ])('refuses %s', (_name, hash) => expect(parseRoomLink(hash)).toBeNull());

  it('knows a room link from a pairing link', () => {
    expect([HASH, `#lang=ko&join=x`, '#ears=wss://join=.example', ''].map(isRoomHash)).toEqual([true, true, false, false]);
  });
});

describe('takeRoomLink', () => {
  it('is null for the app itself', () => expect(takeRoomLink()).toBeNull());

  it('takes the key out of the address bar and survives a reload of the tab', () => {
    location.hash = HASH;
    expect(takeRoomLink()).toEqual({ link });
    expect(location.href).not.toContain('key');
    expect(takeRoomLink()).toEqual({ link });
  });

  it('says so when a link is damaged, in its language, and forgets the room before it', () => {
    location.hash = HASH;
    takeRoomLink();
    location.hash = '#join=abc.example&key=cut&lang=tr';
    expect(takeRoomLink()).toEqual({ closed: 'lost', lang: 'tr' });
    expect(location.hash).toBe('');
    expect(takeRoomLink()).toBeNull();
    location.hash = '#join=abc.example';
    expect(takeRoomLink()).toEqual({ closed: 'lost', lang: navigator.language.slice(0, 2) });
  });

  it('forgets the key once the room has ended, and still says so after a reload', () => {
    location.hash = HASH;
    takeRoomLink();
    forgetRoomLink('ko');
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(SECRET);
    expect(takeRoomLink()).toEqual({ closed: 'ended', lang: 'ko' });
  });

  it('works without storage', () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    location.hash = HASH;
    expect(takeRoomLink(blocked)).toEqual({ link });
    expect(takeRoomLink(blocked)).toBeNull();
    expect(() => forgetRoomLink('ko', blocked)).not.toThrow();
  });
});
