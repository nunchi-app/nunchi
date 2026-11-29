import { describe, expect, it } from 'vitest';
import { allowedLanguages, route } from './router';

describe('route', () => {
  it("follows the engine's role when it has one", () => {
    expect(route({ role: 'owner', language: 'ko' }, 'ko')).toBe('a'); // the owner saying 네
    expect(route({ role: 'other', language: 'en' }, 'ko')).toBe('b');
  });

  it('falls back to the language: the guest language is family, anything else is the owner', () => {
    expect(route({ role: null, language: 'ko' }, 'ko')).toBe('b');
    expect(route({ role: null, language: 'tr' }, 'ko')).toBe('a');
  });
});

describe('allowedLanguages', () => {
  it('is the guest language plus what the owner speaks, without duplicates', () => {
    expect(allowedLanguages({ langB: 'ko', speaks: ['en', 'tr'] })).toEqual(['ko', 'en', 'tr']);
    expect(allowedLanguages({ langB: 'ko', speaks: ['en', 'en'] })).toEqual(['ko', 'en']);
  });
});
