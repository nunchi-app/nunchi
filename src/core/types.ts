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
}

export const TEXT_SCALES = [1, 1.25, 1.5] as const;
export type TextScale = (typeof TEXT_SCALES)[number];

export interface Settings {
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly langA: string;
  readonly langB: string;
  readonly scene: string;
  readonly flipTop: boolean;
  readonly textScale: TextScale;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}
