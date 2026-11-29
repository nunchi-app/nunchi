import { describe, expect, it } from 'vitest';
import { allowedLanguages, route } from './router';

describe('route', () => {
  it('sends the guest language to the family side and anything else to the owner', () => {
    expect(route({ language: 'ko' }, 'ko')).toBe('b');
    expect(route({ language: 'en' }, 'ko')).toBe('a');
    expect(route({ language: 'tr' }, 'ko')).toBe('a');
  });

  it("ignores the engine's role, so a wrong speaker cluster cannot hide family speech from the owner", () => {
    const segment = { role: 'owner' as const, language: 'ko' };
    expect(route(segment, 'ko')).toBe('b');
  });
});

describe('allowedLanguages', () => {
  it('is the guest language plus what the owner speaks, without duplicates', () => {
    expect(allowedLanguages({ langB: 'ko', speaks: ['en', 'tr'] })).toEqual(['ko', 'en', 'tr']);
    expect(allowedLanguages({ langB: 'ko', speaks: ['en', 'en'] })).toEqual(['ko', 'en']);
  });
});
