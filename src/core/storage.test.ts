import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  loadConversation,
  loadRoom,
  loadSpeakerNames,
  saveRoom,
  saveSpeakerNames,
  validateWsUrl,
  loadSettings,
  saveConversation,
  saveSettings,
  validateBaseUrl,
  validateSettings,
} from './storage';
import type { Message, Settings } from './types';

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(initial));
  return {
    get length() {
      return data.size;
    },
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, String(v)),
    removeItem: (k) => void data.delete(k),
    clear: () => data.clear(),
  };
}
const throwingStorage = (): Storage =>
  ({
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('quota');
    },
  }) as unknown as Storage;

const SETTINGS_KEY = 'nunchi.settings.v1';
const CONVERSATION_KEY = 'nunchi.conversation.v1';

describe('validateBaseUrl', () => {
  it.each([
    ['https://api.deepseek.com', 'https://api.deepseek.com'],
    ['  https://api.openai.com/v1//  ', 'https://api.openai.com/v1'],
    ['https://example.com/', 'https://example.com'],
  ])('accepts and normalizes %s', (raw, expected) => {
    expect(validateBaseUrl(raw)).toBe(expected);
  });

  it.each([
    'http://api.deepseek.com',
    'http://localhost:11434/v1',
    'https://user:pass@api.example.com',
    'https://user@api.example.com',
    'https://:pass@api.example.com',
    'https://api.example.com/v1?key=1',
    'https://api.example.com/v1#x',
    'api.deepseek.com',
    '',
  ])('rejects %s', (raw) => {
    expect(validateBaseUrl(raw)).toBeNull();
  });
});

describe('loadSettings / saveSettings', () => {
  it('returns defaults for empty, corrupt or blocked storage', () => {
    expect(loadSettings(memoryStorage())).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(memoryStorage({ [SETTINGS_KEY]: '{oops' }))).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(throwingStorage())).toEqual(DEFAULT_SETTINGS);
  });

  it('round-trips valid settings, every field different from the default', () => {
    const storage = memoryStorage();
    const settings: Settings = {
      apiKey: 'sk-1',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      langA: 'tr',
      langB: 'en',
      scene: 'dinner',
      terms: 'Yebin = 예빈\n냄새 = smell',
      flipTop: false,
      textScale: 1.25,
      engine: 'ears',
      earsUrl: 'wss://abc.trycloudflare.com',
      earsToken: 'Tok_en-123',
      sonioxKey: '',
      deepgramKey: '',
      speaks: ['tr', 'ko'],
      tableSize: 7,
    };
    expect(saveSettings(settings, storage)).toBe(true);
    expect(loadSettings(storage)).toEqual(settings);
  });

  it('replaces each invalid field with its default and drops unknown fields', () => {
    const raw = {
      apiKey: 42,
      baseUrl: 'http://evil.example',
      model: '',
      langA: 'xx',
      langB: 'ko',
      scene: 7,
      flipTop: 'yes',
      textScale: 3,
      extra: true,
    };
    expect(loadSettings(memoryStorage({ [SETTINGS_KEY]: JSON.stringify(raw) }))).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps valid fields when another field is invalid', () => {
    const raw = { ...DEFAULT_SETTINGS, apiKey: 'sk-1', model: 'm', flipTop: false, textScale: 3 };
    expect(loadSettings(memoryStorage({ [SETTINGS_KEY]: JSON.stringify(raw) }))).toEqual({
      ...DEFAULT_SETTINGS,
      apiKey: 'sk-1',
      model: 'm',
      flipTop: false,
    });
  });

  it('keeps listening settings only when valid', () => {
    const raw = {
      ...DEFAULT_SETTINGS,
      engine: 'cloud',
      earsUrl: 'ws://192.168.1.5:8765',
      earsToken: 'bad token!',
      speaks: ['xx', 'ko', 'en'],
      tableSize: 99,
    };
    expect(loadSettings(memoryStorage({ [SETTINGS_KEY]: JSON.stringify(raw) }))).toMatchObject({
      engine: 'off',
      earsUrl: '',
      earsToken: '',
      speaks: ['en'],
      tableSize: 5,
    });
  });

  it('round-trips a Soniox engine and key', () => {
    const storage = memoryStorage();
    const settings: Settings = { ...DEFAULT_SETTINGS, engine: 'soniox', sonioxKey: 'snx-abc123' };
    saveSettings(settings, storage);
    expect(loadSettings(storage)).toEqual(settings);
  });

  it('round-trips a Deepgram engine and key, and keeps a Deepgram key only within 200 characters', () => {
    const storage = memoryStorage();
    const settings: Settings = { ...DEFAULT_SETTINGS, engine: 'deepgram', deepgramKey: '0123abcd' };
    saveSettings(settings, storage);
    expect(loadSettings(storage)).toEqual(settings);
    const stored = (deepgramKey: unknown) =>
      loadSettings(memoryStorage({ [SETTINGS_KEY]: JSON.stringify({ ...DEFAULT_SETTINGS, engine: 'deepgram', deepgramKey }) })).deepgramKey;
    expect(stored('x'.repeat(200))).toHaveLength(200);
    expect(stored('x'.repeat(201))).toBe('');
    expect(stored(42)).toBe('');
  });

  it('keeps the word list as typed, up to 1000 characters', () => {
    const stored = (terms: unknown) =>
      loadSettings(memoryStorage({ [SETTINGS_KEY]: JSON.stringify({ ...DEFAULT_SETTINGS, terms }) })).terms;
    expect(stored('Yebin = 예빈\n냄새 = smell')).toBe('Yebin = 예빈\n냄새 = smell');
    expect(stored('x'.repeat(1_001))).toHaveLength(1_000);
    expect(stored(42)).toBe('');
  });

  it('keeps a Soniox key only within 200 characters', () => {
    const stored = (sonioxKey: unknown) =>
      loadSettings(memoryStorage({ [SETTINGS_KEY]: JSON.stringify({ ...DEFAULT_SETTINGS, engine: 'soniox', sonioxKey }) })).sonioxKey;
    expect(stored('snx-abc')).toBe('snx-abc');
    expect(stored('x'.repeat(200))).toHaveLength(200);
    expect(stored('x'.repeat(201))).toBe('');
    expect(stored(42)).toBe('');
  });

  it('falls back to the reading language when the owner lists no spoken language', () => {
    const raw = { ...DEFAULT_SETTINGS, langA: 'tr', speaks: [] };
    expect(loadSettings(memoryStorage({ [SETTINGS_KEY]: JSON.stringify(raw) })).speaks).toEqual(['tr']);
  });

  it('resets both languages when they are the same', () => {
    const raw = { ...DEFAULT_SETTINGS, langA: 'ko', langB: 'ko' };
    const loaded = loadSettings(memoryStorage({ [SETTINGS_KEY]: JSON.stringify(raw) }));
    expect([loaded.langA, loaded.langB]).toEqual([DEFAULT_SETTINGS.langA, DEFAULT_SETTINGS.langB]);
  });

  it('reports a failed save instead of throwing', () => {
    expect(saveSettings(DEFAULT_SETTINGS, throwingStorage())).toBe(false);
  });
});

describe('loadConversation / saveConversation', () => {
  const done: Message = { id: '1', from: 'a', text: 'Hi', translation: '안녕하세요', status: 'done' };

  it('round-trips messages', () => {
    const storage = memoryStorage();
    const failed: Message = { id: '2', from: 'b', text: '네', translation: '', status: 'error', error: 'rate', detail: 'x' };
    saveConversation([done, failed], storage);
    expect(loadConversation(storage)).toEqual([done, failed]);
  });

  it('keeps the speaker and spoken language of voice messages', () => {
    const storage = memoryStorage();
    const voice: Message = { ...done, speaker: 'abc:2', lang: 'ko' };
    saveConversation([voice], storage);
    expect(loadConversation(storage)).toEqual([voice]);
  });

  it('turns messages that were still pending into interrupted errors', () => {
    const storage = memoryStorage();
    saveConversation([{ ...done, status: 'pending', translation: '안녕' }], storage);
    expect(loadConversation(storage)).toEqual([{ ...done, status: 'error', translation: '', error: 'interrupted' }]);
  });

  it('drops malformed entries and survives corrupt or blocked storage', () => {
    const raw = [done, { id: 3 }, { ...done, id: '4', from: 'c' }, { ...done, id: '5', status: 'error', error: 'nope' }, null];
    expect(loadConversation(memoryStorage({ [CONVERSATION_KEY]: JSON.stringify(raw) }))).toEqual([done]);
    expect(loadConversation(memoryStorage({ [CONVERSATION_KEY]: '{"not":"a list"}' }))).toEqual([]);
    expect(loadConversation(throwingStorage())).toEqual([]);
    expect(saveConversation([done], throwingStorage())).toBe(false);
  });
});

describe('validateWsUrl', () => {
  it.each([
    ['wss://abc.trycloudflare.com', 'wss://abc.trycloudflare.com'],
    [' wss://mac.tail1234.ts.net/ears/ ', 'wss://mac.tail1234.ts.net/ears'],
  ])('accepts %s', (raw, expected) => expect(validateWsUrl(raw)).toBe(expected));

  it.each(['ws://abc.trycloudflare.com', 'https://abc.trycloudflare.com', 'wss://u:p@x.com', 'wss://x.com/?t=1', 'wss://x.com/#a', 'nope'])(
    'rejects %s',
    (raw) => expect(validateWsUrl(raw)).toBeNull(),
  );
});

describe('speaker names', () => {
  it('round-trips names and drops anything that is not a string', () => {
    const storage = memoryStorage();
    saveSpeakerNames({ 'abc:1': 'Baba' }, storage);
    expect(loadSpeakerNames(storage)).toEqual({ 'abc:1': 'Baba' });
    const dirty = memoryStorage({ 'nunchi.speakers.v1': JSON.stringify({ 'a:1': 'An[ne]', 'a:2': 3 }) });
    expect(loadSpeakerNames(dirty)).toEqual({ 'a:1': 'Anne' });
    expect(loadSpeakerNames(throwingStorage())).toEqual({});
  });
});

describe('validateSettings', () => {
  const prev: Settings = { ...DEFAULT_SETTINGS, apiKey: 'sk-deepseek' };

  it('accepts a valid change', () => {
    expect(validateSettings(prev, { ...prev, scene: 'new' })).toBeNull();
  });

  it('rejects an invalid base URL', () => {
    expect(validateSettings(prev, { ...prev, baseUrl: 'http://x.com' })?.field).toBe('baseUrl');
  });

  it('rejects the same language on both sides', () => {
    expect(validateSettings(prev, { ...prev, langB: 'en' })?.field).toBe('langB');
  });

  it('requires the key to be re-entered when the API host changes', () => {
    const moved = { ...prev, baseUrl: 'https://api.openai.com/v1' };
    expect(validateSettings(prev, moved)?.field).toBe('apiKey');
    expect(validateSettings(prev, { ...moved, apiKey: 'sk-openai' })).toBeNull();
  });

  it('accepts the same key on a new host when the owner typed it again', () => {
    const moved = { ...prev, baseUrl: 'https://api.openai.com/v1' };
    expect(validateSettings(prev, moved, true)).toBeNull();
  });

  it('rejects the old key with extra text appended on a new host, even when typed', () => {
    const moved = { ...prev, baseUrl: 'https://evil.example/v1', apiKey: `${prev.apiKey}x` };
    expect(validateSettings(prev, moved, true)?.field).toBe('apiKey');
  });

  it.each(['sk-ab\u200bc', 'sk-한글', 'sk ab'])('rejects a key with characters HTTP headers cannot carry: %j', (apiKey) => {
    expect(validateSettings(prev, { ...prev, apiKey })?.field).toBe('apiKey');
  });

  it('requires a wss:// address and a token when listening uses nunchi-ears', () => {
    const ears = { ...prev, engine: 'ears' as const, earsUrl: 'wss://abc.trycloudflare.com', earsToken: 't0k' };
    expect(validateSettings(prev, ears)).toBeNull();
    expect(validateSettings(prev, { ...ears, earsUrl: 'ws://192.168.1.5' })?.field).toBe('earsUrl');
    expect(validateSettings(prev, { ...ears, earsToken: '' })?.field).toBe('earsToken');
    expect(validateSettings(prev, { ...ears, engine: 'off', earsUrl: '', earsToken: '' })).toBeNull();
  });

  it('requires a printable Soniox key of at most 200 characters when listening uses Soniox', () => {
    const soniox = { ...prev, engine: 'soniox' as const, sonioxKey: 'snx-abc' };
    expect(validateSettings(prev, soniox)).toBeNull();
    expect(validateSettings(prev, { ...soniox, sonioxKey: '' })).toEqual({
      field: 'sonioxKey',
      message: 'Paste your Soniox API key.',
    });
    expect(validateSettings(prev, { ...soniox, sonioxKey: 'snx abc' })?.field).toBe('sonioxKey');
    expect(validateSettings(prev, { ...soniox, sonioxKey: 'x'.repeat(201) })?.field).toBe('sonioxKey');
    expect(validateSettings(prev, { ...soniox, sonioxKey: 'x'.repeat(200) })).toBeNull();
  });

  it('requires a Deepgram key of token characters only, at most 200, when listening uses Deepgram', () => {
    const deepgram = { ...prev, engine: 'deepgram' as const, deepgramKey: '0123456789abcdef0123456789abcdef01234567' };
    expect(validateSettings(prev, deepgram)).toBeNull();
    expect(validateSettings(prev, { ...deepgram, deepgramKey: '' })).toEqual({
      field: 'deepgramKey',
      message: 'Paste your Deepgram API key.',
    });
    expect(validateSettings(prev, { ...deepgram, deepgramKey: '"0123abcd"' })?.field).toBe('deepgramKey');
    expect(validateSettings(prev, { ...deepgram, deepgramKey: '0123 abcd' })?.field).toBe('deepgramKey');
    expect(validateSettings(prev, { ...deepgram, deepgramKey: 'a,b' })?.field).toBe('deepgramKey');
    expect(validateSettings(prev, { ...deepgram, deepgramKey: 'x'.repeat(201) })?.field).toBe('deepgramKey');
    expect(validateSettings(prev, { ...deepgram, deepgramKey: 'x'.repeat(200) })).toBeNull();
    expect(validateSettings(prev, { ...deepgram, sonioxKey: '' })).toBeNull();
  });

  it('does not ask for a key when none was saved before', () => {
    const fresh = { ...DEFAULT_SETTINGS };
    expect(validateSettings(fresh, { ...fresh, baseUrl: 'https://api.openai.com/v1' })).toBeNull();
  });
});

describe('the open room', () => {
  const room = { secret: 'k'.repeat(43), openedAt: 1_700_000_000_000, after: 'm1' };

  it('survives a reload and is gone after End', () => {
    const storage = memoryStorage();
    expect(loadRoom(storage)).toBeNull();
    saveRoom(room, storage);
    expect(loadRoom(storage)).toEqual(room);
    saveRoom(null, storage);
    expect(loadRoom(storage)).toBeNull();
  });

  it.each([
    ['a damaged key', { ...room, secret: 'short' }],
    ['no key', { openedAt: 1 }],
    ['no start', { ...room, openedAt: 'today' }],
    ['something else', 'text'],
  ])('ignores %s', (_name, value) => {
    expect(loadRoom(memoryStorage({ 'nunchi.room.v1': JSON.stringify(value) }))).toBeNull();
  });

  it('keeps only what it knows', () => {
    const storage = memoryStorage({ 'nunchi.room.v1': JSON.stringify({ ...room, after: 7, extra: 1 }) });
    expect(loadRoom(storage)).toEqual({ ...room, after: null });
  });
});
