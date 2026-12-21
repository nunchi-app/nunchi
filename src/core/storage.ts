import { LANGUAGES } from './languages';
import { cleanSpeakerName, type SpeakerNames } from './speakers';
import {
  ERROR_KINDS,
  TEXT_SCALES,
  type ErrorKind,
  type Message,
  type RoomRecord,
  type Settings,
  type SideId,
  type TextScale,
} from './types';

const SETTINGS_KEY = 'nunchi.settings.v1';
const CONVERSATION_KEY = 'nunchi.conversation.v1';
const SPEAKERS_KEY = 'nunchi.speakers.v1';
const ROOM_KEY = 'nunchi.room.v1';
const TABLE_MIN = 2;
const TABLE_MAX = 12;
const EARS_TOKEN = /^[A-Za-z0-9_-]{1,128}$/;
const ROOM_SECRET = /^[A-Za-z0-9_-]{43}$/; // 32 bytes
const SCENE_MAX = 1_000;
const TERMS_MAX = 1_000;
const KEY_MAX = 200;

export const DEFAULT_SETTINGS: Settings = {
  engine: 'off',
  earsUrl: '',
  earsToken: '',
  sonioxKey: '',
  deepgramKey: '',
  speaks: ['en'],
  tableSize: 5,
  apiKey: '',
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-chat',
  langA: 'en',
  langB: 'ko',
  scene: '',
  terms: '',
  flipTop: true,
  textScale: 1,
};

/** `raw` as a URL of exactly `protocol`, without credentials, query, hash or trailing slashes; null if unacceptable. */
function normalizeUrl(raw: string, protocol: 'https:' | 'wss:'): string | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== protocol || url.username || url.password || url.search || url.hash) return null;
    return `${protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

/** Normalized https base URL for the translation API. */
export const validateBaseUrl = (raw: string): string | null => normalizeUrl(raw, 'https:');

/** Normalized wss:// address for nunchi-ears (the PWA is https, so plain ws:// would be blocked). */
export const validateWsUrl = (raw: string): string | null => normalizeUrl(raw, 'wss:');

export interface SettingsError {
  field: 'baseUrl' | 'langB' | 'apiKey' | 'earsUrl' | 'earsToken' | 'sonioxKey' | 'deepgramKey';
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
  return earsError(next) ?? cloudKeyError(next) ?? (movedHost(prev, baseUrl) ? hostMoveError(prev.apiKey, next.apiKey, keyReentered) : null);
}

export const isEarsToken = (token: string): boolean => EARS_TOKEN.test(token);
export const isRoomSecret = (secret: string): boolean => ROOM_SECRET.test(secret);

function earsError(next: Settings): SettingsError | null {
  if (next.engine !== 'ears') return null;
  if (!validateWsUrl(next.earsUrl)) return { field: 'earsUrl', message: 'Use the wss:// address nunchi-ears printed.' };
  if (!EARS_TOKEN.test(next.earsToken)) return { field: 'earsToken', message: 'Paste the token nunchi-ears printed.' };
  return null;
}

/** Each cloud engine's key field; a Deepgram key travels as a WebSocket subprotocol, so it allows token characters only. */
const CLOUD_KEYS = [
  { engine: 'soniox', field: 'sonioxKey', pattern: SENDABLE_KEY, message: 'Paste your Soniox API key.' },
  { engine: 'deepgram', field: 'deepgramKey', pattern: /^[A-Za-z0-9._-]+$/, message: 'Paste your Deepgram API key.' },
] as const;

function cloudKeyError(next: Settings): SettingsError | null {
  const cloud = CLOUD_KEYS.find((c) => c.engine === next.engine);
  if (!cloud) return null;
  const key = next[cloud.field];
  if (!key || key.length > KEY_MAX || !cloud.pattern.test(key)) return { field: cloud.field, message: cloud.message };
  return null;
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

export function loadSpeakerNames(storage: Storage = localStorage): SpeakerNames {
  const entries = Object.entries(asRecord(read(storage, SPEAKERS_KEY)));
  return Object.fromEntries(
    entries.flatMap(([key, name]) => (typeof name === 'string' && cleanSpeakerName(name) ? [[key, cleanSpeakerName(name)]] : [])),
  );
}

export function saveSpeakerNames(names: SpeakerNames, storage: Storage = localStorage): boolean {
  return write(storage, SPEAKERS_KEY, names);
}

export function loadRoom(storage: Storage = localStorage): RoomRecord | null {
  const { secret, openedAt, after } = asRecord(read(storage, ROOM_KEY));
  if (typeof secret !== 'string' || !isRoomSecret(secret) || typeof openedAt !== 'number') return null;
  return { secret, openedAt, after: typeof after === 'string' ? after : null };
}

export function saveRoom(room: RoomRecord | null, storage: Storage = localStorage): boolean {
  return write(storage, ROOM_KEY, room);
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
  const { langA, langB } = sanitizeLanguages(raw);
  return {
    ...sanitizeListening(raw, langA, langB),
    apiKey: str(raw.apiKey, d.apiKey),
    baseUrl: validateBaseUrl(str(raw.baseUrl, '')) ?? d.baseUrl,
    model: str(raw.model, '').trim() || d.model,
    langA,
    langB,
    scene: str(raw.scene, d.scene).slice(0, SCENE_MAX),
    terms: str(raw.terms, d.terms).slice(0, TERMS_MAX),
    flipTop: typeof raw.flipTop === 'boolean' ? raw.flipTop : d.flipTop,
    textScale: TEXT_SCALES.includes(raw.textScale as TextScale) ? (raw.textScale as TextScale) : d.textScale,
  };
}

/** Both languages, reset to the defaults together when invalid or equal. */
function sanitizeLanguages(raw: Raw): { langA: string; langB: string } {
  const d = DEFAULT_SETTINGS;
  const langA = isLang(raw.langA) ? raw.langA : d.langA;
  const langB = isLang(raw.langB) ? raw.langB : d.langB;
  return langA === langB ? { langA: d.langA, langB: d.langB } : { langA, langB };
}

function sanitizeListening(raw: Raw, langA: string, langB: string) {
  const d = DEFAULT_SETTINGS;
  return {
    engine: sanitizeEngine(raw.engine),
    earsUrl: validateWsUrl(str(raw.earsUrl, '')) ?? d.earsUrl,
    earsToken: EARS_TOKEN.test(str(raw.earsToken, '')) ? str(raw.earsToken, '') : d.earsToken,
    sonioxKey: sanitizeKey(str(raw.sonioxKey, '')),
    deepgramKey: sanitizeKey(str(raw.deepgramKey, '')),
    speaks: sanitizeSpeaks(raw.speaks, langA, langB),
    tableSize: sanitizeTableSize(raw.tableSize),
  };
}

const sanitizeEngine = (value: unknown): Settings['engine'] =>
  value === 'ears' || value === 'soniox' || value === 'deepgram' ? value : DEFAULT_SETTINGS.engine;

/** The key is a string of at most 200 characters; a longer leftover is dropped rather than stored forever. */
const sanitizeKey = (value: string): string => (value.length <= KEY_MAX ? value : '');

function sanitizeSpeaks(value: unknown, langA: string, langB: string): string[] {
  const speaks = Array.isArray(value) ? value.filter((l): l is string => isLang(l) && l !== langB) : [];
  return speaks.length > 0 ? speaks : [langA];
}

const sanitizeTableSize = (value: unknown): number =>
  typeof value === 'number' && Number.isInteger(value) && value >= TABLE_MIN && value <= TABLE_MAX
    ? value
    : DEFAULT_SETTINGS.tableSize;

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
  if (raw.status === 'pending') return { ...base, ...voiceFields(raw), translation: '', status: 'error', error: 'interrupted' };
  return {
    ...base,
    translation: str(raw.translation, ''),
    status: raw.status,
    ...(raw.error !== undefined && { error: raw.error }),
    ...(typeof raw.detail === 'string' && { detail: raw.detail }),
    ...voiceFields(raw),
  };
}

const voiceFields = (raw: Raw) => ({
  ...(typeof raw.speaker === 'string' && raw.speaker.length <= 120 && { speaker: raw.speaker }),
  ...(typeof raw.lang === 'string' && /^[a-z]{2,3}$/.test(raw.lang) && { lang: raw.lang }),
});

const STATUSES: readonly unknown[] = ['pending', 'done', 'error'];
const hasIdentity = (raw: Raw) =>
  typeof raw.id === 'string' && (raw.from === 'a' || raw.from === 'b') && typeof raw.text === 'string';
const hasValidState = (raw: Raw) =>
  STATUSES.includes(raw.status) && (raw.error === undefined || ERROR_KINDS.includes(raw.error as ErrorKind));
const isRawMessage = (raw: Raw): raw is Raw & RawMessage => hasIdentity(raw) && hasValidState(raw);
