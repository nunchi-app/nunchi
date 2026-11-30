import { describe, expect, it } from 'vitest';
import { language } from '../core/languages';
import { guestStatus, liveEntries, ownerStatus, speakerColor, speakerLabel } from './present';
import type { Segment } from './types';

const en = language('en').ui;
const ko = language('ko').ui;

describe('ownerStatus', () => {
  it.each<[Parameters<typeof ownerStatus>[0], string | undefined, string | null]>([
    ['listening', undefined, 'Listening · abc.trycloudflare.com'],
    ['listening', 'recording', 'Listening · abc.trycloudflare.com · ● Recording'],
    ['connecting', undefined, 'Listening · abc.trycloudflare.com'],
    ['reconnecting', undefined, 'Reconnecting…'],
    ['paused', 'hidden', 'Paused · tap the mic to resume'],
    ['failed', 'mic', "Microphone blocked. Allow it in the browser's site settings."],
    ['failed', 'auth', 'nunchi-ears rejected the token. Check Settings.'],
    ['failed', 'connect', "Can't reach nunchi-ears. Is it running on your Mac?"],
    ['failed', 'weird', "Can't reach nunchi-ears. Is it running on your Mac?"],
    ['off', 'replaced', 'Listening moved to another device.'],
    ['off', undefined, null],
  ])('%s (%s)', (state, detail, expected) => {
    expect(ownerStatus(state, detail, en, 'wss://abc.trycloudflare.com')).toBe(expected);
  });
});

describe('guestStatus', () => {
  it('tells the family only while the phone is really listening, or paused', () => {
    expect(guestStatus('listening', ko)).toBe('듣고 있어요');
    expect(guestStatus('paused', ko)).toBe('일시 정지됨');
    expect(guestStatus('reconnecting', ko)).toBeNull();
    expect(guestStatus('failed', ko)).toBeNull();
  });

  it('shows the recording mark in English and Korean, and leaves it off otherwise', () => {
    expect(ownerStatus('listening', 'recording', en, 'wss://abc.trycloudflare.com')).toBe('Listening · abc.trycloudflare.com · ● Recording');
    expect(ownerStatus('listening', undefined, en, 'wss://abc.trycloudflare.com')).toBe('Listening · abc.trycloudflare.com');
    expect(ownerStatus('listening', 'recording', ko, 'wss://abc.trycloudflare.com')).toBe('듣고 있어요 · abc.trycloudflare.com · ● 녹음 중');
    expect(ownerStatus('listening', undefined, ko, 'wss://abc.trycloudflare.com')).toBe('듣고 있어요 · abc.trycloudflare.com');
    expect(guestStatus('listening', en, 'recording')).toBe('Listening · ● Recording');
    expect(guestStatus('listening', en)).toBe('Listening');
    expect(guestStatus('listening', ko, 'recording')).toBe('듣고 있어요 · ● 녹음 중');
    expect(guestStatus('listening', ko)).toBe('듣고 있어요');
  });
});

describe('speakerLabel', () => {
  it('uses the given name, or "Speaker N" from the label', () => {
    expect(speakerLabel('S1:2', { 'S1:2': 'Baba' }, en)).toBe('Baba');
    expect(speakerLabel('S1:3', {}, en)).toBe('Speaker 3');
  });
});

describe('speakerColor', () => {
  it('is stable for a key and stays within the six chip colours', () => {
    const first = speakerColor('S1:3');
    expect(speakerColor('S1:3')).toBe(first);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThanOrEqual(5);
  });

  it('is the sum of all character codes modulo 6, so neighbouring labels get neighbouring colours', () => {
    expect(speakerColor('S1:2')).toBe(0); // 83 + 49 + 58 + 50 = 240
    expect(speakerColor('S1:3')).toBe(1);
  });
});

describe('liveEntries', () => {
  const seg = (over: Partial<Segment>): Segment => ({
    key: 'S1:1',
    speaker: 'S1:2',
    role: 'other',
    language: 'ko',
    text: '그래서',
    final: false,
    ...over,
  });

  it("shows family speech with the speaker's label and the owner's own speech as their bubble", () => {
    const entries = liveEntries([seg({}), seg({ key: 'S1:2', role: 'owner', language: 'en', text: 'so', speaker: 'S1:1' })], 'ko', (k) => `L(${k})`);
    expect(entries).toEqual([
      { key: 'S1:1', own: false, label: 'L(S1:2)', text: '그래서', lang: 'ko' },
      { key: 'S1:2', own: true, text: 'so', lang: 'en' },
    ]);
  });

  it('passes a draft on, and leaves the label out when the engine cannot tell who spoke', () => {
    expect(liveEntries([seg({ speaker: null, draft: 'So…' })], 'ko', () => 'x')).toEqual([
      { key: 'S1:1', own: false, text: '그래서', lang: 'ko', draft: 'So…' },
    ]);
  });
});
