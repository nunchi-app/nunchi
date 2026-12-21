import { BACKOFF_MS } from '../listen/controller';
import { parseMessage, type Raw } from '../listen/ears';
import { abandon, OPEN, OPEN_TIMEOUT_MS, type SocketLike } from '../listen/socket';

const PING_MS = 15_000;
const SILENT_PINGS_MAX = 3;
/** After the page becomes visible again: how long an open-looking socket may take to prove it is alive. */
const PROBE_MS = 4_000;

/** Why there is no use in trying again. `outdated`: this nunchi-ears has no relay yet. */
export type RoomStop = 'auth' | 'ended' | 'replaced' | 'outdated';
const NO_RELAY = 'expected hello'; // what a nunchi-ears from before `/room` answers to any other first frame

export interface RoomEvents {
  /** The relay let us in; `answer` is its `room` message. Also after every reconnect. */
  onOpen(answer: Raw): void;
  /** The relay says who came or left. */
  onNotice(notice: Raw): void;
  onSealed(frame: Uint8Array<ArrayBuffer>): void;
  /** Not connected; it keeps trying. */
  onDown(): void;
  onStop(reason: RoomStop): void;
}

export type RoomSocketCtor = new (url: string) => SocketLike;

/** A connection to nunchi-ears' relay (`/room`) that comes back by itself until it is stopped or refused for good. */
export class RoomConnection {
  private socket?: SocketLike;
  private open = false;
  private attempts = 0;
  private silentPings = 0;
  private opening?: ReturnType<typeof setTimeout>;
  private ping?: ReturnType<typeof setInterval>;
  private retry?: ReturnType<typeof setTimeout>;
  private probe?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly relay: string,
    private readonly first: object,
    private readonly events: RoomEvents,
    private readonly Socket: RoomSocketCtor = WebSocket as unknown as RoomSocketCtor,
  ) {}

  start(): void {
    this.drop();
    const socket = new this.Socket(`${this.relay}/room`);
    socket.binaryType = 'arraybuffer';
    this.socket = socket;
    socket.onopen = () => socket.send(JSON.stringify(this.first));
    socket.onmessage = (event) => this.receive(event.data);
    socket.onerror = () => undefined; // a close event always follows
    socket.onclose = () => this.lost();
    this.opening = setTimeout(() => this.lost(), OPEN_TIMEOUT_MS);
  }

  stop(): void {
    this.drop();
  }

  sendSealed(frame: Uint8Array<ArrayBuffer>): void {
    if (this.open && this.socket?.readyState === OPEN) this.socket.send(frame);
  }

  send(message: object): void {
    if (this.open && this.socket?.readyState === OPEN) this.socket.send(JSON.stringify(message));
  }

  /** The page is visible again: reconnect now instead of waiting, or check that the open socket still works. */
  wake(): void {
    if (this.retry !== undefined) {
      this.attempts = 0;
      return this.start();
    }
    if (!this.open) return;
    this.sendPing();
    clearTimeout(this.probe);
    this.probe = setTimeout(() => this.lost(), PROBE_MS);
  }

  private receive(data: unknown): void {
    this.silentPings = 0;
    clearTimeout(this.probe);
    if (data instanceof ArrayBuffer) return this.events.onSealed(new Uint8Array(data));
    const message = parseMessage(data);
    if (!message) return;
    if (message.type === 'error') return this.refused(message);
    if (message.type === 'room') return this.opened(message);
    if (message.type !== 'pong') this.events.onNotice(message);
  }

  private opened(answer: Raw): void {
    clearTimeout(this.opening);
    this.open = true;
    this.attempts = 0;
    this.ping = setInterval(() => {
      this.silentPings += 1;
      if (this.silentPings >= SILENT_PINGS_MAX) this.lost();
      else this.sendPing();
    }, PING_MS);
    this.events.onOpen(answer);
  }

  private refused(error: Raw): void {
    const stop = stopFor(error);
    if (!stop) return; // the relay closes next, and we try again
    this.drop();
    this.events.onStop(stop);
  }

  private lost(): void {
    this.drop();
    const delay = BACKOFF_MS[Math.min(this.attempts, BACKOFF_MS.length - 1)]!;
    this.attempts += 1;
    this.retry = setTimeout(() => this.start(), delay);
    this.events.onDown();
  }

  private sendPing(): void {
    this.send({ type: 'ping', t: Date.now() });
  }

  private drop(): void {
    clearTimeout(this.opening);
    clearInterval(this.ping);
    clearTimeout(this.retry);
    clearTimeout(this.probe);
    this.retry = undefined;
    this.open = false;
    this.silentPings = 0;
    if (this.socket) abandon(this.socket);
    this.socket = undefined;
  }
}

function stopFor({ code, message }: Raw): RoomStop | null {
  if (code === 'auth' || code === 'ended' || code === 'replaced') return code;
  return code === 'bad_request' && message === NO_RELAY ? 'outdated' : null;
}
