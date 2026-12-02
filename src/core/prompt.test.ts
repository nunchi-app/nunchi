import { describe, expect, it } from 'vitest';
import {
  buildLiveMessages,
  buildMessages,
  cleanTranslation,
  displayText,
  historyWindow,
  systemPrompt,
} from './prompt';
import type { Message, Settings } from './types';

const settings: Settings = {
  engine: 'off',
  earsUrl: '',
  earsToken: '',
  sonioxKey: '',
    deepgramKey: '',
  speaks: ['en'],
  tableSize: 5,
  apiKey: 'k',
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-chat',
  langA: 'en',
  langB: 'ko',
  scene: "Dinner with my partner's parents.",
  terms: '',
  flipTop: true,
  textScale: 1,
};

const msg = (i: number, over: Partial<Message> = {}): Message => ({
  id: `m${i}`,
  from: i % 2 === 0 ? 'a' : 'b',
  text: `text ${i}`,
  translation: `translation ${i}`,
  status: 'done',
  ...over,
});
const range = (n: number) => Array.from({ length: n }, (_, i) => msg(i));

describe('systemPrompt', () => {
  it('names both languages, includes both language notes and the scene as written by Person A', () => {
    const prompt = systemPrompt(settings);
    expect(prompt).toContain('Person A reads English and speaks English. Person B speaks Korean.');
    expect(prompt).toContain('English: natural spoken English');
    expect(prompt).toContain('어머님/아버님');
    expect(prompt).toContain("Scene (written by Person A): Dinner with my partner's parents.");
  });

  it('says "not specified" for a blank scene', () => {
    expect(systemPrompt({ ...settings, scene: '  ' })).toContain('Scene (written by Person A): not specified');
  });

  it('says which languages the owner speaks and how named speakers are tagged', () => {
    const prompt = systemPrompt({ ...settings, speaks: ['en', 'tr'] });
    expect(prompt).toContain('Person A reads English and speaks English or Turkish.');
    expect(prompt).toContain('[B:Name→English]');
  });

  it('adds the word list after the scene, one cleaned line per entry', () => {
    const prompt = systemPrompt({ ...settings, terms: 'Yebin = 예빈\n\nYebin = 예빈\n냄새 = smell' });
    expect(prompt).toContain(
      "Scene (written by Person A): Dinner with my partner's parents.\n" +
        'Word list (written by Person A): Yebin=예빈; 냄새=smell. When a line has a form in the target language, ' +
        'use it; otherwise names follow rule 6 and words are translated normally.',
    );
  });

  it('leaves the word list out when the field is blank', () => {
    expect(systemPrompt({ ...settings, terms: ' \n ' })).not.toContain('Word list');
  });

  it('keeps a single-piece line in the word list', () => {
    expect(systemPrompt({ ...settings, terms: 'Seongsu' })).toContain('Word list (written by Person A): Seongsu.');
  });

  it('forbids answering questions', () => {
    expect(systemPrompt(settings)).toMatch(/never answer/i);
  });
});

describe('historyWindow', () => {
  it('uses only done messages before the given index', () => {
    const messages = [msg(0), msg(1, { status: 'pending' }), msg(2, { status: 'error' }), msg(3), msg(4)];
    expect(historyWindow(messages, 4).map((m) => m.id)).toEqual(['m0', 'm3']);
  });

  it.each([
    [20, 0],
    [21, 10],
    [30, 10],
    [31, 20],
  ])('with %i earlier messages starts at a multiple of 10 (%i)', (n, start) => {
    const window = historyWindow(range(n + 1), n);
    expect(window[0]!.id).toBe(`m${start}`);
    expect(window.at(-1)!.id).toBe(`m${n - 1}`);
  });

  it('drops blocks of 10 from the oldest end while over the character budget', () => {
    const long = (i: number) => msg(i, { text: 'x'.repeat(400), translation: 'y'.repeat(400) });
    const messages = Array.from({ length: 16 }, (_, i) => long(i));
    // 15 earlier messages × 800 chars = 12,000 > 6,000 → start 10 → 5 × 800 = 4,000
    expect(historyWindow(messages, 15).map((m) => m.id)).toEqual(['m10', 'm11', 'm12', 'm13', 'm14']);
  });

  it('keeps a history of exactly 6,000 characters', () => {
    const sized = (i: number) => msg(i, { text: 'x'.repeat(300), translation: 'y'.repeat(300) });
    const messages = Array.from({ length: 11 }, (_, i) => sized(i)); // 10 earlier × 600 = 6,000
    expect(historyWindow(messages, 10)).toHaveLength(10);
  });

  it('returns nothing for the first message', () => {
    expect(historyWindow([msg(0)], 0)).toEqual([]);
  });
});

describe('buildMessages', () => {
  it('sends system, then history as tagged user/assistant pairs, then the tagged new message', () => {
    const messages = [msg(0), msg(1), msg(2, { text: 'He says hi.', status: 'pending', translation: '' })];
    expect(buildMessages(settings, messages, 2)).toEqual([
      { role: 'system', content: systemPrompt(settings) },
      { role: 'user', content: '[A→Korean]\ntext 0' },
      { role: 'assistant', content: 'translation 0' },
      { role: 'user', content: '[B→English]\ntext 1' },
      { role: 'assistant', content: 'translation 1' },
      { role: 'user', content: '[A→Korean]\nHe says hi.' },
    ]);
  });

  it('tags a family turn with the speaker\'s name when it has one', () => {
    const voice = msg(1, { speaker: 's:2', status: 'pending', text: '많이 드세요' });
    const named = buildMessages(settings, [voice], 0, { 's:2': 'Baba' }).at(-1)!;
    expect(named.content).toBe('[B:Baba→English]\n많이 드세요');
    expect(buildMessages(settings, [voice], 0).at(-1)!.content).toBe('[B→English]\n많이 드세요');
  });

  it('targets the language of the side that did not write the message', () => {
    const last = buildMessages(settings, [msg(1, { status: 'pending' })], 0).at(-1)!;
    expect(last.content).toBe('[B→English]\ntext 1');
  });

  it('keeps the system prompt identical across turns so the prefix cache hits', () => {
    const messages = range(5);
    expect(buildMessages(settings, messages, 1)[0]).toEqual(buildMessages(settings, messages, 4)[0]);
  });
});

describe('buildLiveMessages', () => {
  it('reuses the system prompt and history the final at the end would get, then appends the live turn', () => {
    const live = msg(3, { from: 'b', text: '많이 드세요', status: 'pending', translation: '' });
    const messages = [...range(3), live];
    expect(buildLiveMessages(settings, messages.slice(0, -1), live)).toEqual(buildMessages(settings, messages, 3));
  });

  it('tags the live turn with its speaker name, like the final', () => {
    const live = msg(1, { speaker: 's:2', status: 'pending', text: '많이 드세요' });
    expect(buildLiveMessages(settings, [], live, { 's:2': 'Baba' }).at(-1)!.content).toBe('[B:Baba→English]\n많이 드세요');
    expect(buildLiveMessages(settings, [], live).at(-1)!.content).toBe('[B→English]\n많이 드세요');
  });
});

describe('cleanTranslation', () => {
  it('strips an echoed tag and surrounding whitespace', () => {
    expect(cleanTranslation('  [A→Korean]\n안녕하세요 ', 'Hello')).toBe('안녕하세요');
  });

  it('strips an echoed tag that carries a speaker name', () => {
    expect(cleanTranslation('[B:Baba→English] Eat a lot', 'x')).toBe('Eat a lot');
  });

  it.each([
    ['"Hello"', 'Hello'],
    ['“Hello”', 'Hello'],
    ['「안녕」', '안녕'],
  ])('strips wrapping quotes the original did not have: %s', (raw, expected) => {
    expect(cleanTranslation(raw, 'x')).toBe(expected);
  });

  it('keeps quotes the speaker used', () => {
    expect(cleanTranslation('"Merhaba"', '"안녕"')).toBe('"Merhaba"');
  });

  it('returns nothing when the reply was only an echoed tag or empty quotes', () => {
    expect(cleanTranslation('[A→Korean]\n', 'Hello')).toBe('');
    expect(cleanTranslation('""', 'Hello')).toBe('');
  });

  it('keeps quotes around separate phrases even when the text starts and ends with one', () => {
    expect(cleanTranslation('"Hi" and "bye"', 'x')).toBe('"Hi" and "bye"');
  });

  it('keeps quotes that do not wrap the whole text', () => {
    expect(cleanTranslation('He said "hi" to me', 'x')).toBe('He said "hi" to me');
  });
});

describe('displayText', () => {
  it.each(['[', '[A→Ko', '[A→Korea', '[A→Korean', '[B→Englis', '  [A→Turkish'])(
    'shows nothing while an echoed tag is unfinished: %s',
    (partial) => {
      expect(displayText(partial, 'x')).toBe('');
    },
  );

  it('drops an opening quote while streaming when the speaker used none', () => {
    expect(displayText('"안녕하세요, 어머', 'Hello')).toBe('안녕하세요, 어머');
    expect(displayText('"Merhaba', '"안녕"')).toBe('"Merhaba');
  });

  it('shows short replies as soon as they arrive', () => {
    expect(displayText('네', 'Yes')).toBe('네');
  });

  it('shows cleaned text once enough has arrived', () => {
    expect(displayText('[A→Korean]\n안녕하세요, 어머님', 'x')).toBe('안녕하세요, 어머님');
  });

  it('shows short text that already contains a line break', () => {
    expect(displayText('네\n', 'x')).toBe('네');
  });
});
