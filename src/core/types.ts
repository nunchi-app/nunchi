export type SideId = 'a' | 'b'; // a = owner (holds the phone), b = guest (across the table)

export const ERROR_KINDS = [
  'auth',
  'balance',
  'rate',
  'config',
  'server',
  'network',
  'timeout',
  'empty',
  'interrupted',
] as const;
export type ErrorKind = (typeof ERROR_KINDS)[number];

/** Only the owner can fix these (key, balance, model/URL); the guest is never asked to retry them. */
export const OWNER_FIXABLE: ReadonlySet<ErrorKind> = new Set<ErrorKind>(['auth', 'balance', 'config']);

export interface Message {
  readonly id: string;
  readonly from: SideId;
  readonly text: string;
  readonly translation: string;
  readonly status: 'pending' | 'done' | 'error';
  readonly error?: ErrorKind;
  readonly detail?: string;
  /** Voice turns: engine speaker key (`session:label`) and the language that was spoken. */
  readonly speaker?: string;
  readonly lang?: string;
}

/** An open two-phone room, kept so it survives a reload of the owner's page. */
export interface RoomRecord {
  /** The key in the QR code: 32 bytes, base64url. */
  readonly secret: string;
  readonly openedAt: number;
  /** The last message before the room opened: guests see only what came later. */
  readonly after: string | null;
}

export const TEXT_SCALES = [1, 1.25, 1.5] as const;
export type TextScale = (typeof TEXT_SCALES)[number];

export type ListenEngineKind = 'off' | 'ears' | 'soniox' | 'deepgram';

export interface Settings {
  readonly engine: ListenEngineKind;
  readonly earsUrl: string;
  readonly earsToken: string;
  /** Soniox API key (BYOK); sent only to api.soniox.com to mint a single-use stream key. */
  readonly sonioxKey: string;
  /** Deepgram API key (BYOK); sent only to api.deepgram.com, as the stream's token. */
  readonly deepgramKey: string;
  /** Languages the owner speaks aloud; the first is their main one. */
  readonly speaks: readonly string[];
  /** Upper bound for speaker labels the engine may create. */
  readonly tableSize: number;
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly langA: string;
  readonly langB: string;
  readonly scene: string;
  /** Names and words the owner wants heard and translated as written, one entry per line. */
  readonly terms: string;
  readonly flipTop: boolean;
  readonly textScale: TextScale;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}
