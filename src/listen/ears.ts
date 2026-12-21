import { abandon, OPEN, OPEN_TIMEOUT_MS, type SocketLike } from './socket';
import type {
  AudioInput,
  EngineErrorKind,
  EngineEvent,
  ListenEngine,
  ListenOptions,
  Segment,
  VoiceControl,
  VoiceInfo,
} from './types';

export const PING_MS = 15_000;
/** Ping intervals without any message before the connection counts as lost; the server waits 45 s too. */
const SILENT_PINGS_MAX = 3;
const NAME_MAX = 24;
const VOICE_ID = /^v\d+$/;
const VOICE_ERRORS: readonly string[] = ['too_short', 'full', 'save', 'off'];

type SocketCtor = new (url: string) => SocketLike;
type Emit = (event: EngineEvent) => void;
export type Raw = Record<string, unknown>;

/** A remembered voice keeps its `ears:` key across sessions; everything else stays per session. */
export const speakerKey = (session: string, id: string): string => (VOICE_ID.test(id) ? `ears:${id}` : `${session}:${id}`);

/** The server's own label for a PWA key: `ears:v3` and `S1:2` become `v3` and `2`. */
export const serverLabel = (key: string): string => key.slice(key.lastIndexOf(':') + 1);

/** Client for the nunchi-ears protocol v1 (docs/designs/voice_design_draft.md §7). One connection per start(). */
export class EarsEngine implements ListenEngine {
  private socket?: SocketLike;
  private session = '';
  private ready = false;
  private stopped = false;
  private opening?: ReturnType<typeof setTimeout>;
  private ping?: ReturnType<typeof setInterval>;
  private silentPings = 0;

  constructor(
    private readonly url: string,
    private readonly token: string,
    private readonly Socket: SocketCtor = WebSocket as unknown as SocketCtor,
  ) {}

  start(input: AudioInput, options: ListenOptions, emit: Emit): void {
    this.stopped = false;
    const socket = new this.Socket(this.url);
    socket.binaryType = 'arraybuffer';
    this.socket = socket;
    socket.onopen = () => socket.send(JSON.stringify(this.hello(input, options)));
    socket.onmessage = (event) => this.receive(event.data, emit);
    socket.onerror = () => undefined; // a close event always follows and carries the outcome
    socket.onclose = () => {
      this.halt();
      if (!this.stopped) emit({ type: 'state', state: 'stopped' });
    };
    this.opening = setTimeout(() => this.giveUp(emit), OPEN_TIMEOUT_MS);
    input.onFrame((frame) => {
      if (this.ready && socket.readyState === OPEN) socket.send(frame);
    });
  }

  stop(): void {
    this.stopped = true;
    const socket = this.socket;
    this.halt();
    if (socket?.readyState === OPEN) socket.send(JSON.stringify({ type: 'bye' }));
    socket?.close(1000);
  }

  control(message: VoiceControl): void {
    const socket = this.socket;
    if (!this.ready || socket?.readyState !== OPEN) return;
    const name = message.type === 'forget' ? undefined : message.name;
    socket.send(JSON.stringify({ type: message.type, speaker: serverLabel(message.speaker), ...(name && { name }) }));
  }

  private hello(input: AudioInput, options: ListenOptions) {
    const { languages, maxSpeakers, terms } = options;
    return {
      type: 'hello',
      token: this.token,
      sampleRate: input.sampleRate,
      languages,
      maxSpeakers,
      ...(terms.length > 0 && { terms }),
    };
  }

  /** No event will tell the outcome of this connection, so report it as closed; the controller reconnects. */
  private giveUp(emit: Emit): void {
    this.halt();
    if (this.socket) abandon(this.socket);
    emit({ type: 'state', state: 'stopped' });
  }

  private halt(): void {
    clearTimeout(this.opening);
    clearInterval(this.ping);
    this.ready = false;
  }

  private receive(data: unknown, emit: Emit): void {
    this.silentPings = 0;
    const msg = parseMessage(data);
    if (!msg) return;
    if (msg.type === 'ready') return this.onReady(msg, emit);
    const event = toEvent(msg, (id) => speakerKey(this.session, String(id)));
    if (event) emit(event);
  }

  private onReady(msg: Raw, emit: Emit): void {
    this.session = String(msg.session ?? '');
    this.ready = true;
    clearTimeout(this.opening);
    this.ping = setInterval(() => this.keepAlive(emit), PING_MS);
    emit({ type: 'state', state: 'listening', recording: msg.recording === true });
    const voices = voiceList(msg.voices);
    if (voices) emit({ type: 'voices', voices });
  }

  /** The server answers every ping. A phone that changes networks can hold a dead socket for minutes. */
  private keepAlive(emit: Emit): void {
    this.silentPings += 1;
    if (this.silentPings >= SILENT_PINGS_MAX) return this.giveUp(emit);
    this.socket?.send(JSON.stringify({ type: 'ping', t: Date.now() }));
  }
}

/** A text frame as a JSON object; malformed frames from a server are ignored, never fatal. */
export function parseMessage(data: unknown): Raw | null {
  if (typeof data !== 'string') return null;
  try {
    const value: unknown = JSON.parse(data);
    return value && typeof value === 'object' ? (value as Raw) : null;
  } catch {
    return null;
  }
}

const ERROR_KINDS: Readonly<Record<string, EngineErrorKind>> = { auth: 'auth', replaced: 'replaced' };

function toEvent(msg: Raw, key: (id: unknown) => string): EngineEvent | null {
  switch (msg.type) {
    case 'segment':
      return toSegment(msg, key);
    case 'drop':
      return { type: 'drop', key: key(msg.id) };
    case 'speakers':
      return { type: 'speakers', merge: rekey(msg.merge, key) };
    case 'voices':
      return toVoices(msg);
    case 'error':
      return { type: 'error', kind: ERROR_KINDS[String(msg.code)] ?? 'engine', detail: String(msg.message ?? '') };
    default:
      return null; // pong and unknown types
  }
}

function toSegment(msg: Raw, key: (id: unknown) => string): EngineEvent | null {
  if (typeof msg.text !== 'string' || typeof msg.language !== 'string') return null;
  const role = msg.role === 'owner' || msg.role === 'other' ? msg.role : null;
  const name = voiceName(msg.name);
  const segment: Segment = {
    key: key(msg.id),
    speaker: msg.speaker === null || msg.speaker === undefined ? null : key(msg.speaker),
    role,
    language: msg.language,
    text: msg.text,
    final: msg.final === true,
    ...(name && { name }),
  };
  return { type: 'segment', segment };
}

function toVoices(msg: Raw): EngineEvent {
  if (typeof msg.error === 'string' && VOICE_ERRORS.includes(msg.error)) return { type: 'voices', error: msg.error };
  const voices = voiceList(msg.voices);
  return voices ? { type: 'voices', voices } : { type: 'voices' };
}

function voiceList(raw: unknown): VoiceInfo[] | null {
  if (!Array.isArray(raw)) return null;
  const voices: VoiceInfo[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const { id, name } = entry as Raw;
    if (typeof id !== 'string' || !VOICE_ID.test(id)) continue;
    const clean = voiceName(name);
    if (clean) voices.push({ id, name: clean });
  }
  return voices;
}

function voiceName(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const name = raw.trim();
  return name.length >= 1 && name.length <= NAME_MAX ? name : undefined;
}

function rekey(merge: unknown, key: (id: unknown) => string): Record<string, string> {
  const entries = Object.entries(merge && typeof merge === 'object' ? merge : {});
  return Object.fromEntries(entries.map(([from, to]) => [key(from), key(to)]));
}
