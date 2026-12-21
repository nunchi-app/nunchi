import { parseMessage } from './ears';
import { abandon, OPEN, OPEN_TIMEOUT_MS, type SocketLike } from './socket';
import type {
  AudioInput,
  EngineErrorKind,
  EngineEvent,
  ListenEngine,
  ListenOptions,
  Segment,
} from './types';

/**
 * Shared pieces of the cloud engines (Soniox, Deepgram): the token stream that turns provider tokens into
 * nunchi Segments, and the socket lifecycle (designs soniox_engine_design.md §8, deepgram_engine_design.md §8–9).
 */

const CLOSE_WAIT_MS = 2_000;
/** After this many final characters a partial uses the finals' language only, as its final will. */
const LANGUAGE_LOCK_CHARS = 8;

/** Prefix for every key this page load produces; a reload must never revive an old key. */
export const PAGE = Math.random().toString(36).slice(2, 8);
let connections = 0;

/** A fresh number per connection: provider speaker ids restart on every stream. */
export const nextConnection = (): number => ++connections;

export type Raw = Record<string, unknown>;
type Emit = (event: EngineEvent) => void;
export type TokenEvent = { type: 'segment'; segment: Segment } | { type: 'drop'; key: string };

/** One spoken piece; `<end>` closes the open utterance, `<fin>` is ignored. */
export interface Token {
  readonly text: string;
  readonly final: boolean;
  readonly speaker?: string;
  readonly language?: string;
}

export type SocketCtor = new (url: string, protocols: string[]) => SocketLike;

export interface CloudDeps {
  fetch?: typeof fetch;
  Socket?: SocketCtor;
  now?: () => number;
}

/** Where to connect, or why not. */
export type Dial = { url: string; protocols: string[] } | { error: 'auth' | 'quota' | 'connect' };
/** One provider message in nunchi terms; null means nothing to do. */
export type Read = { tokens: Token[] } | { finished: true } | { error: EngineErrorKind; detail: string } | null;

export const halts = (kind: EngineErrorKind): boolean => kind === 'auth' || kind === 'quota';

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

/**
 * Turns provider tokens into nunchi Segments. Pure: no socket, no timers.
 * One open utterance at a time; finals accumulate, the non-final tail is replaced by each response.
 */
export class TokenStream {
  private utterance?: Utterance;
  private previous?: string;
  private count = 0;

  /** `prefix` is `<source>:<page><connection>`; keys are `<prefix>:u<n>`, speakers `<prefix>:<speaker>`. */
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
      key: `${this.prefix}:u${this.count}`,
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
    const text = (open.finals + open.tail).trim();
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
    const text = open.finals.trim();
    if (text.length === 0) return open.shown ? { type: 'drop', key: open.key } : null;
    const language = this.resolve(open.langs);
    this.previous = language;
    return {
      type: 'segment',
      segment: { key: open.key, speaker: this.speakerKey(open.speaker), role: null, language, text, final: true },
    };
  }

  private partialLanguage(open: Utterance): string {
    return open.finalChars >= LANGUAGE_LOCK_CHARS ? this.resolve(open.langs) : this.resolve(open.langs, open.tailLangs);
  }

  /** The majority language, coerced into the allowed set; a language the provider invents never flips the side. */
  private resolve(...maps: readonly Map<string, number>[]): string {
    const best = leader(maps);
    const family = this.allowed[0] ?? '';
    if (!best) return family;
    return this.allowed.includes(best) ? best : (this.previous ?? family);
  }

  private speakerKey(speaker: string | undefined): string | null {
    return speaker ? `${this.prefix}:${speaker}` : null;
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

/**
 * The socket lifecycle both cloud engines share. One connection per start(); after stop() the engine
 * emits nothing; halting errors (`auth`, `quota`) never emit `stopped`.
 */
export abstract class CloudEngine implements ListenEngine {
  /** `soniox` or `deepgram`: the first part of every key. */
  protected abstract readonly source: string;
  /** Sent on stop() while the socket is open, asking the server to finish. */
  protected abstract readonly endMessage: string;
  protected readonly fetchImpl: typeof fetch;
  protected readonly Socket: SocketCtor;
  private socket?: SocketLike;
  private abort = new AbortController();
  private tokens = new TokenStream('', []);
  private emit: Emit = () => undefined;
  /** Waits for the socket to open, and after stop() for the server to finish. */
  private timer?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private halting = false;
  private listening = false;
  private wasOpen = false;

  /** `apiKey` is the owner's own key (BYOK); each engine decides where it may travel. */
  constructor(
    protected readonly apiKey: string,
    {
      // A bare `fetch` called as this.fetchImpl(...) would run with the engine as `this`: "Illegal invocation".
      fetch: fetchImpl = (...args: Parameters<typeof fetch>) => fetch(...args),
      Socket = WebSocket as unknown as SocketCtor,
    }: CloudDeps = {},
  ) {
    this.fetchImpl = fetchImpl;
    this.Socket = Socket;
  }

  protected abstract dial(input: AudioInput, options: ListenOptions, abort: AbortController): Promise<Dial>;
  protected abstract read(message: Raw): Read;

  /** Runs once the socket is open (Soniox sends its config here). */
  protected configure(_socket: SocketLike, _input: AudioInput, _options: ListenOptions): void {}

  /** Why a socket closed before it opened; null means no known cause (just reconnect). */
  protected unopened(_abort: AbortController): Promise<EngineErrorKind | null> {
    return Promise.resolve(null);
  }

  start(input: AudioInput, options: ListenOptions, emit: Emit): void {
    this.stopped = false;
    this.halting = false;
    this.listening = false;
    this.wasOpen = false;
    this.emit = emit;
    this.tokens = new TokenStream(`${this.source}:${PAGE}${nextConnection()}`, options.languages);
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
    this.abort.abort();
    this.flush();
    const socket = this.socket;
    if (socket?.readyState === OPEN) socket.send(this.endMessage);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.close(), CLOSE_WAIT_MS);
  }

  private async open(input: AudioInput, options: ListenOptions, emit: Emit, abort: AbortController): Promise<void> {
    const dial = await this.dial(input, options, abort);
    if (this.stopped) return; // stop() during the request owns the outcome
    if ('error' in dial) return this.failDial(dial.error, emit);
    this.connect(dial.url, dial.protocols, input, options, emit);
  }

  private failDial(kind: EngineErrorKind, emit: Emit): void {
    emit({ type: 'error', kind });
    if (!halts(kind)) emit({ type: 'state', state: 'stopped' });
  }

  private connect(url: string, protocols: string[], input: AudioInput, options: ListenOptions, emit: Emit): void {
    let socket: SocketLike;
    try {
      socket = new this.Socket(url, protocols);
    } catch {
      return this.failDial('connect', emit);
    }
    socket.binaryType = 'arraybuffer';
    this.socket = socket;
    socket.onopen = () => this.onOpen(socket, input, options);
    socket.onmessage = (event) => this.receive(event.data, emit);
    socket.onerror = () => undefined; // a close event always follows and carries the outcome
    socket.onclose = () => void this.onClose(emit);
    this.timer = setTimeout(() => this.giveUp(socket, emit), OPEN_TIMEOUT_MS);
  }

  /** The socket never opened and no close event will come: treat it as closed. */
  private giveUp(socket: SocketLike, emit: Emit): void {
    abandon(socket);
    void this.onClose(emit);
  }

  private onOpen(socket: SocketLike, input: AudioInput, options: ListenOptions): void {
    this.wasOpen = true;
    if (this.stopped) return this.close();
    clearTimeout(this.timer);
    this.configure(socket, input, options);
  }

  private receive(data: unknown, emit: Emit): void {
    const message = parseMessage(data);
    if (!message) return;
    const reply = this.read(message);
    if (!reply) return;
    if ('finished' in reply) return reply.finished ? this.close() : undefined;
    if (this.stopped) return; // after stop() only `finished` matters: it lets the socket close early
    if ('error' in reply) return this.fail(reply.error, reply.detail, emit);
    this.announce(emit);
    this.emitAll(this.tokens.push(reply.tokens));
  }

  /** `listening` waits for the first error-free message, so a stream refused right away never resets the backoff. */
  private announce(emit: Emit): void {
    if (this.listening) return;
    this.listening = true;
    emit({ type: 'state', state: 'listening' });
  }

  private fail(kind: EngineErrorKind, detail: string, emit: Emit): void {
    this.halting = halts(kind);
    this.flush();
    emit({ type: 'error', kind, detail });
    this.close();
  }

  private async onClose(emit: Emit): Promise<void> {
    clearTimeout(this.timer);
    this.socket = undefined;
    if (this.stopped || this.halting) return;
    const kind = this.wasOpen ? null : await this.unopened(this.abort);
    if (this.stopped) return; // stop() during the check owns the outcome
    this.flush();
    if (kind) emit({ type: 'error', kind });
    if (!kind || !halts(kind)) emit({ type: 'state', state: 'stopped' });
  }

  private flush(): void {
    this.emitAll(this.tokens.flush());
  }

  private emitAll(events: readonly TokenEvent[]): void {
    for (const event of events) this.emit(event);
  }

  private close(): void {
    clearTimeout(this.timer);
    const socket = this.socket;
    this.socket = undefined;
    socket?.close(1000);
  }
}
