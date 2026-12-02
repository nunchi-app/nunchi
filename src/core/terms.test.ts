import { describe, expect, it } from 'vitest';
import { termLines, termPieces } from './terms';

describe('termLines', () => {
  it('splits lines, trims them and drops empty lines and duplicates', () => {
    expect(termLines('  Yebin = 예빈  \n\n냄새 = smell\nYebin = 예빈\n')).toEqual(['Yebin=예빈', '냄새=smell']);
  });

  it('presses = against its words and turns control characters into spaces', () => {
    expect(termLines('Yebin   =   예빈\u0000\n냄새\t=\tsmell')).toEqual(['Yebin=예빈', '냄새=smell']);
  });

  it('drops a line that holds only equals signs', () => {
    expect(termLines('=\n = \n==\nYebin = 예빈')).toEqual(['Yebin=예빈']);
  });

  it('returns nothing for a blank field', () => {
    expect(termLines('   \n\t\n')).toEqual([]);
  });
});

describe('termPieces', () => {
  it('splits each line on =, trims the pieces and keeps them once in order', () => {
    expect(termPieces('Yebin = 예빈\n냄새 = smell\n예빈 = Yebin')).toEqual(['Yebin', '예빈', '냄새', 'smell']);
  });

  it('keeps a line without = as one piece', () => {
    expect(termPieces('Seongsu')).toEqual(['Seongsu']);
  });

  it('drops pieces longer than sixty characters', () => {
    expect(termPieces(`ok\n${'x'.repeat(61)}`)).toEqual(['ok']);
    expect(termPieces('y'.repeat(60))).toEqual(['y'.repeat(60)]);
  });

  it('keeps the first fifty pieces', () => {
    const text = Array.from({ length: 60 }, (_, i) => `w${i}`).join('\n');
    expect(termPieces(text)).toHaveLength(50);
    expect(termPieces(text).at(-1)).toBe('w49');
  });
});
