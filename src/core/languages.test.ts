import { describe, expect, it } from 'vitest';
import { LANGUAGES, language, needsKeyboardHint } from './languages';
import { ERROR_KINDS } from './types';

describe('languages', () => {
  it('ships English, Turkish and Korean', () => {
    expect(LANGUAGES.map((l) => l.code)).toEqual(['en', 'tr', 'ko']);
  });

  it.each(LANGUAGES.map((l) => [l.code, l] as const))('%s has every UI string and every error message', (_code, lang) => {
    const { errors, listenStopped, voiceErrors, room, ...strings } = lang.ui;
    const { stopped, ...roomStrings } = room;
    Object.values({ ...strings, ...stopped, ...roomStrings }).forEach((s) => expect(s.trim()).not.toBe(''));
    ERROR_KINDS.forEach((kind) => expect(errors[kind]?.trim(), kind).toBeTruthy());
    (['mic', 'auth', 'quota', 'connect', 'replaced', 'cloudAuth', 'cloudConnect'] as const).forEach((k) => expect(listenStopped[k]?.trim(), k).toBeTruthy());
    (['too_short', 'full', 'save', 'off'] as const).forEach((k) => expect(voiceErrors[k]?.trim(), k).toBeTruthy());
    expect(room.phones).toContain('{n}');
    expect(lang.endonym && lang.promptName && lang.promptNotes).toBeTruthy();
  });

  it('falls back to English for an unknown code', () => {
    expect(language('xx').code).toBe('en');
    expect(language('ko').endonym).toBe('한국어');
  });

  it('tells the owner never to call Korean parents 당신', () => {
    expect(language('ko').promptNotes).toContain('당신');
    expect(language('ko').promptNotes).toContain('어머님/아버님');
  });
});

describe('needsKeyboardHint', () => {
  it('asks a Korean guest to switch keyboards when only Latin letters were typed', () => {
    expect(needsKeyboardHint('ko', 'dkssud')).toBe(true);
  });

  it('stays quiet once Hangul appears, for empty input, and for languages without a hint', () => {
    expect(needsKeyboardHint('ko', '안녕 hi')).toBe(false);
    expect(needsKeyboardHint('ko', '  ')).toBe(false);
    expect(needsKeyboardHint('ko', '123 :)')).toBe(false);
    expect(needsKeyboardHint('en', 'hello')).toBe(false);
  });
});
