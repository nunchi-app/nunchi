import { describe, expect, it } from 'vitest';
import { cleanSpeakerName, renameSpeaker } from './speakers';

describe('cleanSpeakerName', () => {
  it('removes characters that would break a prompt tag and caps the length', () => {
    expect(cleanSpeakerName('  Ba[ba]→\nX  ')).toBe('Baba X');
    expect(cleanSpeakerName('a'.repeat(40))).toHaveLength(24);
  });
});

describe('renameSpeaker', () => {
  it('sets, replaces and (with an empty name) removes a name without mutating the map', () => {
    const names = { 's:1': 'Baba' };
    expect(renameSpeaker(names, 's:2', 'Anne')).toEqual({ 's:1': 'Baba', 's:2': 'Anne' });
    expect(renameSpeaker(names, 's:1', '  ')).toEqual({});
    expect(names).toEqual({ 's:1': 'Baba' });
  });
});
