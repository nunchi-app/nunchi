import { LANGUAGES } from './languages';
import { ERROR_KINDS, TEXT_SCALES, type ErrorKind, type Message, type Settings, type SideId, type TextScale } from './types';

const SETTINGS_KEY = 'nunchi.settings.v1';
const CONVERSATION_KEY = 'nunchi.conversation.v1';
const SCENE_MAX = 1_000;

export const DEFAULT_SETTINGS: Settings = {
  apiKey: '',
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-chat',
  langA: 'en',
  langB: 'ko',
  scene: '',
  flipTop: true,
  textScale: 1,
};

/** Normalized https base URL without credentials, query, hash or trailing slashes; null if unacceptable. */
export function validateBaseUrl(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null;
    return url.origin + url.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export interface SettingsError {
  field: 'baseUrl' | 'langB' | 'apiKey';
  message: string;
}

// Printable ASCII only: anything else cannot travel in an HTTP header and fails as a confusing network error.
const SENDABLE_KEY = /^[\x21-\x7E]*$/;

/**
 * `keyReentered`: the owner typed into the key field after changing the host, so the
 * same key on the new host is a deliberate choice rather than a leftover.
 */
export function validateSettings(prev: Settings, next: Settings, keyReentered = false): SettingsError | null {
  const baseUrl = validateBaseUrl(next.baseUrl);
  if (!baseUrl) return { field: 'baseUrl', message: 'Use an https:// address without a query or password.' };
  if (next.langA === next.langB) return { field: 'langB', message: 'Pick two different languages.' };
  if (!SENDABLE_KEY.test(next.apiKey)) {
    return { field: 'apiKey', message: 'Paste the key again: it contains spaces, non-Latin letters or invisible characters.' };
  }
  return movedHost(prev, baseUrl) ? hostMoveError(prev.apiKey, next.apiKey, keyReentered) : null;
}

const movedHost = (prev: Settings, baseUrl: string) => new URL(baseUrl).origin !== new URL(prev.baseUrl).origin;

function hostMoveError(oldKey: string, newKey: string, keyReentered: boolean): SettingsError | null {
  if (oldKey === '') return null;
  if (newKey === oldKey && !keyReentered) {
    return { field: 'apiKey', message: 'Enter the API key for the new provider. Your old key is not sent there.' };
  }
  if (newKey !== oldKey && newKey.includes(oldKey)) {
    return { field: 'apiKey', message: 'The old key is still in the field. Clear it and paste only the new key.' };
  }
  return null;
}

// Persistence is best-effort: storage can be blocked or full, and the conversation still works in memory.
export function loadSettings(storage: Storage = localStorage): Settings {
  return sanitizeSettings(read(storage, SETTINGS_KEY));
}

export function saveSettings(settings: Settings, storage: Storage = localStorage): boolean {
  return write(storage, SETTINGS_KEY, settings);
}

export function loadConversation(storage: Storage = localStorage): Message[] {
  const raw = read(storage, CONVERSATION_KEY);
  return Array.isArray(raw) ? raw.flatMap((m) => sanitizeMessage(m) ?? []) : [];
}

export function saveConversation(messages: readonly Message[], storage: Storage = localStorage): boolean {
  return write(storage, CONVERSATION_KEY, messages);
}

function read(storage: Storage, key: string): unknown {
  try {
    return JSON.parse(storage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

function write(storage: Storage, key: string, value: unknown): boolean {
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

type Raw = Record<string, unknown>;
const asRecord = (value: unknown): Raw => (value && typeof value === 'object' ? (value as Raw) : {});
const str = (value: unknown, fallback: string) => (typeof value === 'string' ? value : fallback);
const isLang = (value: unknown): value is string => LANGUAGES.some((l) => l.code === value);

function sanitizeSettings(value: unknown): Settings {
  const raw = asRecord(value);
  const d = DEFAULT_SETTINGS;
  const langA = isLang(raw.langA) ? raw.langA : d.langA;
  const langB = isLang(raw.langB) ? raw.langB : d.langB;
  const sameLanguage = langA === langB;
  return {
    apiKey: str(raw.apiKey, d.apiKey),
    baseUrl: validateBaseUrl(str(raw.baseUrl, '')) ?? d.baseUrl,
    model: str(raw.model, '').trim() || d.model,
    langA: sameLanguage ? d.langA : langA,
    langB: sameLanguage ? d.langB : langB,
    scene: str(raw.scene, d.scene).slice(0, SCENE_MAX),
    flipTop: typeof raw.flipTop === 'boolean' ? raw.flipTop : d.flipTop,
    textScale: TEXT_SCALES.includes(raw.textScale as TextScale) ? (raw.textScale as TextScale) : d.textScale,
  };
}

interface RawMessage {
  id: string;
  from: SideId;
  text: string;
  status: Message['status'];
  error?: ErrorKind;
  translation?: unknown;
  detail?: unknown;
}

function sanitizeMessage(value: unknown): Message | null {
  const raw = asRecord(value);
  if (!isRawMessage(raw)) return null;
  const base = { id: raw.id, from: raw.from, text: raw.text };
  // A message still pending when the page went away never finished: offer a retry instead.
  if (raw.status === 'pending') return { ...base, translation: '', status: 'error', error: 'interrupted' };
  return {
    ...base,
    translation: str(raw.translation, ''),
    status: raw.status,
    ...(raw.error !== undefined && { error: raw.error }),
    ...(typeof raw.detail === 'string' && { detail: raw.detail }),
  };
}

const STATUSES: readonly unknown[] = ['pending', 'done', 'error'];
const hasIdentity = (raw: Raw) =>
  typeof raw.id === 'string' && (raw.from === 'a' || raw.from === 'b') && typeof raw.text === 'string';
const hasValidState = (raw: Raw) =>
  STATUSES.includes(raw.status) && (raw.error === undefined || ERROR_KINDS.includes(raw.error as ErrorKind));
const isRawMessage = (raw: Raw): raw is Raw & RawMessage => hasIdentity(raw) && hasValidState(raw);
