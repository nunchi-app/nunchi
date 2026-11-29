import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  loadConversation,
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
      flipTop: false,
      textScale: 1.25,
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

  it('does not ask for a key when none was saved before', () => {
    const fresh = { ...DEFAULT_SETTINGS };
    expect(validateSettings(fresh, { ...fresh, baseUrl: 'https://api.openai.com/v1' })).toBeNull();
  });
});
