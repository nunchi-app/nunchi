import { describe, expect, it } from 'vitest';
import type { Message } from '../core/types';
import { coalesce, segmentToMessage } from './turns';
import type { Segment } from './types';

const seg = (over: Partial<Segment> = {}): Segment => ({
  key: 's:1',
  speaker: 's:2',
  role: 'other',
  language: 'ko',
  text: ' 많이 드세요 ',
  final: true,
  ...over,
});

describe('segmentToMessage', () => {
  it('makes a pending message with the speaker and spoken language', () => {
    expect(segmentToMessage(seg(), 'b', 'id1')).toEqual({
      id: 'id1',
      from: 'b',
      text: '많이 드세요',
      translation: '',
      status: 'pending',
      speaker: 's:2',
      lang: 'ko',
    });
  });

  it('leaves the speaker out when the engine could not tell, and drops empty text', () => {
    expect(segmentToMessage(seg({ speaker: null }), 'b', 'x')).not.toHaveProperty('speaker');
    expect(segmentToMessage(seg({ text: '   ' }), 'b', 'x')).toBeNull();
  });
});

describe('coalesce', () => {
  const queued: Message = { id: 'm1', from: 'b', text: '그래서', translation: '', status: 'pending', speaker: 's:2', lang: 'ko' };
  const next: Message = { ...queued, id: 'm2', text: '내일 가요' };
  const always = () => true;

  it("appends to the same speaker's message that has not started translating", () => {
    expect(coalesce([queued], next, always)).toEqual([{ ...queued, text: '그래서 내일 가요' }]);
  });

  it.each<[string, Message, (id: string) => boolean]>([
    ['another speaker', { ...queued, speaker: 's:3' }, always],
    ['a finished message', { ...queued, status: 'done' }, always],
    ['a typed message', { ...queued, speaker: undefined }, always],
    ['the other side', { ...queued, from: 'a' }, always],
    ['a message already translating', queued, () => false],
  ])('does not merge into %s', (_case, last, canMerge) => {
    expect(coalesce([last], next, canMerge)).toBeNull();
  });

  it('does nothing for an empty conversation', () => {
    expect(coalesce([], next, always)).toBeNull();
  });
});
