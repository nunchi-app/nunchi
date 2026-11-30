import type { AudioInput, EngineErrorKind, EngineEvent, ListenEngine, ListenOptions, Segment } from './types';

export const PING_MS = 15_000;
const OPEN = 1;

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
type SocketCtor = new (url: string) => SocketLike;
type Emit = (event: EngineEvent) => void;
type Raw = Record<string, unknown>;

/** Client for the nunchi-ears protocol v1 (docs/designs/voice_design_draft.md §7). One connection per start(). */
export class EarsEngine implements ListenEngine {
  private socket?: SocketLike;
  private session = '';
  private ready = false;
  private stopped = false;
  private ping?: ReturnType<typeof setInterval>;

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

  private hello(input: AudioInput, options: ListenOptions) {
    const { languages, maxSpeakers } = options;
    return { type: 'hello', token: this.token, sampleRate: input.sampleRate, languages, maxSpeakers };
  }

  private halt(): void {
    clearInterval(this.ping);
    this.ready = false;
  }

  private receive(data: unknown, emit: Emit): void {
    const msg = parse(data);
    if (!msg) return;
    if (msg.type === 'ready') return this.onReady(msg, emit);
    const event = toEvent(msg, (id) => `${this.session}:${id}`);
    if (event) emit(event);
  }

  private onReady(msg: Raw, emit: Emit): void {
    this.session = String(msg.session ?? '');
    this.ready = true;
    this.ping = setInterval(() => this.socket?.send(JSON.stringify({ type: 'ping', t: Date.now() })), PING_MS);
    emit({ type: 'state', state: 'listening', recording: msg.recording === true });
  }
}

function parse(data: unknown): Raw | null {
  if (typeof data !== 'string') return null;
  try {
    const value: unknown = JSON.parse(data);
    return value && typeof value === 'object' ? (value as Raw) : null;
  } catch {
    return null; // a malformed message from the server is ignored, not fatal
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
    case 'error':
      return { type: 'error', kind: ERROR_KINDS[String(msg.code)] ?? 'engine', detail: String(msg.message ?? '') };
    default:
      return null; // pong and unknown types
  }
}

function toSegment(msg: Raw, key: (id: unknown) => string): EngineEvent | null {
  if (typeof msg.text !== 'string' || typeof msg.language !== 'string') return null;
  const role = msg.role === 'owner' || msg.role === 'other' ? msg.role : null;
  const segment: Segment = {
    key: key(msg.id),
    speaker: msg.speaker === null || msg.speaker === undefined ? null : key(msg.speaker),
    role,
    language: msg.language,
    text: msg.text,
    final: msg.final === true,
  };
  return { type: 'segment', segment };
}

function rekey(merge: unknown, key: (id: unknown) => string): Record<string, string> {
  const entries = Object.entries(merge && typeof merge === 'object' ? merge : {});
  return Object.fromEntries(entries.map(([from, to]) => [key(from), key(to)]));
}
