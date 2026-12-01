import { parseMessage } from './ears';
import type {
  AudioInput,
  EngineErrorKind,
  EngineEvent,
  ListenEngine,
  ListenOptions,
  Segment,
} from './types';

const KEY_URL = 'https://api.soniox.com/v1/auth/temporary-api-key';
const WS_URL = 'wss://stt-rt.soniox.com/transcribe-websocket';
const KEY_TIMEOUT_MS = 10_000;
const CLOSE_WAIT_MS = 2_000;
const KEY_EXPIRY_S = 60;
const MAX_ENDPOINT_DELAY_MS = 1_000;
/** After this many final characters a partial uses the finals' language only, as its final will. */
const LANGUAGE_LOCK_CHARS = 8;
const OPEN = 1;

/** Prefix for every key this page load produces; a reload must never revive an old key. */
const PAGE = Math.random().toString(36).slice(2, 8);
let connections = 0;

interface SocketLike {
  readyState: number;
  binaryType: string;
  send(data: string | ArrayBufferView): void;
  close(code?: number): void;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
}
export type SocketCtor = new (url: string, protocols: string[]) => SocketLike;

export interface SonioxDeps {
  fetch?: typeof fetch;
  Socket?: SocketCtor;
  now?: () => number;
}

type Raw = Record<string, unknown>;
type Emit = (event: EngineEvent) => void;
type TokenEvent = { type: 'segment'; segment: Segment } | { type: 'drop'; key: string };

/** One Soniox token: `text` is the spoken piece, `<end>`/`<fin>` are control tokens. */
interface Token {
  readonly text: string;
  readonly final: boolean;
  readonly speaker?: string;
  readonly language?: string;
}

/** The provisional tail of one response; each response replaces it. */
interface Tail {
  text: string;
  langs: Map<string, number>;
  seen: boolean;
}

interface Utterance {
  readonly key: string;
  speaker?: string;
  finals: string;
  finalChars: number;
  readonly langs: Map<string, number>;
  tail: string;
  tailLangs: Map<string, number>;
  shown: boolean;
}

/** Soniox error types that halt Listen like a wrong key; everything else reconnects. */
const AUTH_ERRORS: readonly string[] = ['unauthenticated', 'permission_denied'];
const QUOTA_ERRORS: readonly string[] = [
  'organization_balance_exhausted',
  'limit_exceeded',
  'max_concurrent_connections_reached',
  'max_duration_reached',
];

function errorKind(type: string): EngineErrorKind {
  if (AUTH_ERRORS.includes(type)) return 'auth';
  if (QUOTA_ERRORS.includes(type)) return 'quota';
  return 'engine';
}

const halts = (kind: EngineErrorKind): boolean => kind === 'auth' || kind === 'quota';

/**
 * Turns Soniox tokens into nunchi Segments (design §4 and §8.3–8.5). Pure: no socket, no timers.
 * One open utterance at a time; finals accumulate, the non-final tail is replaced by each response.
 */
class TokenStream {
  private utterance?: Utterance;
  private previous?: string;
  private count = 0;

  constructor(
    private readonly prefix: string,
    private readonly allowed: readonly string[],
  ) {}

  push(tokens: readonly Token[]): TokenEvent[] {
    const events: TokenEvent[] = [];
    const tail: Tail = { text: '', langs: new Map(), seen: false };
    for (const token of tokens) this.consume(token, tail, events);
    this.setTail(tail);
    const partial = this.partial(tail);
    if (partial) events.push({ type: 'segment', segment: partial });
    return events;
  }

  flush(): TokenEvent[] {
    const closed = this.close();
    return closed ? [closed] : [];
  }

  private consume(token: Token, tail: Tail, events: TokenEvent[]): void {
    if (token.text === '<end>') return pushIf(events, this.close());
    if (token.text === '<fin>' || token.text.length === 0) return;
    if (token.final) return this.consumeFinal(token, tail, events);
    this.consumeTail(token, tail);
  }

  private consumeFinal(token: Token, tail: Tail, events: TokenEvent[]): void {
    if (this.foreign(token)) pushIf(events, this.close());
    this.begin(token.speaker);
    this.appendFinal(token);
    tail.seen = true;
  }

  private consumeTail(token: Token, tail: Tail): void {
    if (this.foreign(token)) return;
    this.begin(token.speaker);
    tail.text += token.text;
    countLanguage(tail.langs, token.language, token.text);
    tail.seen = true;
  }

  /** A tail token from another person waits for its final, so a caption never changes chips mid-sentence. */
  private foreign(token: Token): boolean {
    const speaker = this.utterance?.speaker;
    return Boolean(speaker && token.speaker && speaker !== token.speaker);
  }

  private begin(speaker?: string): void {
    const open = this.utterance;
    if (open) {
      if (!open.speaker && speaker) open.speaker = speaker;
      return;
    }
    this.count += 1;
    this.utterance = {
      key: `soniox:${this.prefix}:u${this.count}`,
      speaker,
      finals: '',
      finalChars: 0,
      langs: new Map(),
      tail: '',
      tailLangs: new Map(),
      shown: false,
    };
  }

  private appendFinal(token: Token): void {
    const open = this.utterance;
    if (!open) return;
    open.finals += token.text;
    open.finalChars += token.text.length;
    countLanguage(open.langs, token.language, token.text);
  }

  private setTail(tail: Tail): void {
    const open = this.utterance;
    if (!open) return;
    open.tail = tail.text;
    open.tailLangs = tail.langs;
  }

  private partial(tail: Tail): Segment | null {
    const open = this.utterance;
    if (!open || !tail.seen) return null;
    const text = open.finals + open.tail;
    if (text.length === 0) return null;
    open.shown = true;
    return {
      key: open.key,
      speaker: this.speakerKey(open.speaker),
      role: null,
      language: this.partialLanguage(open),
      text,
      final: false,
    };
  }

  private close(): TokenEvent | null {
    const open = this.utterance;
    if (!open) return null;
    this.utterance = undefined;
    if (open.finals.length === 0) return open.shown ? { type: 'drop', key: open.key } : null;
    const language = this.resolve(open.langs);
    this.previous = language;
    return {
      type: 'segment',
      segment: { key: open.key, speaker: this.speakerKey(open.speaker), role: null, language, text: open.finals, final: true },
    };
  }

  private partialLanguage(open: Utterance): string {
    return open.finalChars >= LANGUAGE_LOCK_CHARS ? this.resolve(open.langs) : this.resolve(open.langs, open.tailLangs);
  }

  /** The majority language, coerced into the allowed set; a language Soniox invents never flips the side. */
  private resolve(...maps: readonly Map<string, number>[]): string {
    const best = leader(maps);
    const family = this.allowed[0] ?? '';
    if (!best) return family;
    return this.allowed.includes(best) ? best : (this.previous ?? family);
  }

  private speakerKey(speaker: string | undefined): string | null {
    return speaker ? `soniox:${this.prefix}:${speaker}` : null;
  }
}

function pushIf(events: TokenEvent[], event: TokenEvent | null): void {
  if (event) events.push(event);
}

function countLanguage(counts: Map<string, number>, language: string | undefined, text: string): void {
  if (!language) return;
  counts.set(language, (counts.get(language) ?? 0) + text.length);
}

/** The language with the most characters across the given maps; ties keep the earlier language. */
function leader(maps: readonly Map<string, number>[]): string | undefined {
  const counts = new Map<string, number>();
  for (const map of maps) for (const [language, count] of map) counts.set(language, (counts.get(language) ?? 0) + count);
  let best: string | undefined;
  let bestCount = 0;
  for (const [language, count] of counts) {
    if (count > bestCount) {
      best = language;
      bestCount = count;
    }
  }
  return best;
}

function tokenList(raw: unknown): Token[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    const token = toToken(entry);
    return token ? [token] : [];
  });
}

function toToken(raw: unknown): Token | null {
  if (!raw || typeof raw !== 'object') return null;
  const { text, is_final, speaker, language } = raw as Raw;
  if (typeof text !== 'string') return null;
  return {
    text,
    final: is_final === true,
    ...(speaker !== undefined && speaker !== null && { speaker: String(speaker) }),
    ...(typeof language === 'string' && { language }),
  };
}

type KeyResult = { key: string } | { error: 'auth' | 'connect' };

/** Soniox real-time speech-to-text (design docs/designs/soniox_engine_design.md). One connection per start(). */
export class SonioxEngine implements ListenEngine {
  private readonly conn = ++connections;
  private readonly fetchImpl: typeof fetch;
  private readonly Socket: SocketCtor;
  private socket?: SocketLike;
  private abort?: AbortController;
  private tokens?: TokenStream;
  private emit?: Emit;
  private timer?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private halting = false;
  private listening = false;

  constructor(
    private readonly apiKey: string,
    private readonly context: string,
    deps: SonioxDeps = {},
  ) {
    this.fetchImpl = deps.fetch ?? fetch;
    this.Socket = deps.Socket ?? (WebSocket as unknown as SocketCtor);
  }

  start(input: AudioInput, options: ListenOptions, emit: Emit): void {
    this.stopped = false;
    this.halting = false;
    this.listening = false;
    this.emit = emit;
    this.tokens = new TokenStream(`${PAGE}${this.conn}`, options.languages);
    input.onFrame((frame) => {
      if (!this.stopped && this.socket?.readyState === OPEN) this.socket.send(frame);
    });
    const abort = new AbortController();
    this.abort = abort;
    void this.open(input, options, emit, abort);
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.abort?.abort();
    this.flush();
    const socket = this.socket;
    if (socket?.readyState === OPEN) socket.send('');
    this.timer = setTimeout(() => this.close(), CLOSE_WAIT_MS);
  }

  private async open(input: AudioInput, options: ListenOptions, emit: Emit, abort: AbortController): Promise<void> {
    const result = await this.temporaryKey(abort);
    if (this.stopped) return; // stop() during the key request owns the outcome
    if ('error' in result) return this.failKey(result.error, emit);
    this.connect(input, options, emit, result.key);
  }

  private async temporaryKey(abort: AbortController): Promise<KeyResult> {
    const timeout = setTimeout(() => abort.abort(), KEY_TIMEOUT_MS);
    try {
      const response = await this.fetchImpl(KEY_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ usage_type: 'transcribe_websocket', expires_in_seconds: KEY_EXPIRY_S, single_use: true }),
        signal: abort.signal,
      });
      if (response.status === 401 || response.status === 403) return { error: 'auth' };
      if (!response.ok) return { error: 'connect' };
      return readKey(await response.json());
    } catch {
      return { error: 'connect' };
    } finally {
      clearTimeout(timeout);
    }
  }

  private failKey(kind: EngineErrorKind, emit: Emit): void {
    emit({ type: 'error', kind });
    if (!halts(kind)) emit({ type: 'state', state: 'stopped' });
  }

  private connect(input: AudioInput, options: ListenOptions, emit: Emit, key: string): void {
    const socket = new this.Socket(WS_URL, ['soniox-api-key', key]);
    socket.binaryType = 'arraybuffer';
    this.socket = socket;
    socket.onopen = () => socket.send(JSON.stringify(config(input, options, this.context)));
    socket.onmessage = (event) => this.receive(event.data, emit);
    socket.onerror = () => undefined; // a close event always follows and carries the outcome
    socket.onclose = () => this.onClose(emit);
  }

  private receive(data: unknown, emit: Emit): void {
    const message = parseMessage(data);
    if (!message) return;
    if (this.stopped) return this.afterStop(message);
    if (typeof message.error_type === 'string') return this.fail(message, emit);
    this.handleMessage(message, emit);
  }

  /** After stop() only the server's `finished` still matters: it lets the socket close early. */
  private afterStop(message: Raw): void {
    if (message.finished === true) this.close();
  }

  private handleMessage(message: Raw, emit: Emit): void {
    if (message.finished === true) return this.close();
    this.announce(emit);
    this.emitAll(this.tokens?.push(tokenList(message.tokens)) ?? []);
  }

  /** Soniox only answers once audio flows, so `listening` waits for the first error-free response. */
  private announce(emit: Emit): void {
    if (this.listening) return;
    this.listening = true;
    emit({ type: 'state', state: 'listening' });
  }

  private fail(message: Raw, emit: Emit): void {
    const kind = errorKind(String(message.error_type));
    this.halting = halts(kind);
    const detail = typeof message.error_message === 'string' ? message.error_message : '';
    emit({ type: 'error', kind, detail });
    this.close();
  }

  private flush(): void {
    this.emitAll(this.tokens?.flush() ?? []);
  }

  private emitAll(events: readonly TokenEvent[]): void {
    for (const event of events) this.emit?.(event);
  }

  private onClose(emit: Emit): void {
    clearTimeout(this.timer);
    this.socket = undefined;
    if (this.stopped || this.halting) return;
    this.stopped = true;
    emit({ type: 'state', state: 'stopped' });
  }

  private close(): void {
    clearTimeout(this.timer);
    const socket = this.socket;
    this.socket = undefined;
    socket?.close(1000);
  }
}

function readKey(raw: unknown): KeyResult {
  const key = raw && typeof raw === 'object' ? (raw as Raw).api_key : undefined;
  return typeof key === 'string' && key.length > 0 ? { key } : { error: 'connect' };
}

function config(input: AudioInput, options: ListenOptions, context: string) {
  const scene = context.trim();
  return {
    model: 'stt-rt-v6',
    audio_format: 'pcm_s16le',
    sample_rate: input.sampleRate,
    num_channels: 1,
    language_hints: options.languages,
    enable_language_identification: true,
    enable_speaker_diarization: true,
    enable_endpoint_detection: true,
    max_endpoint_delay_ms: MAX_ENDPOINT_DELAY_MS,
    ...(scene ? { context: { text: scene } } : {}),
  };
}
