import type { RoomRecord } from '../core/types';
import type { Raw } from '../listen/ears';
import { RoomConnection, type RoomSocketCtor, type RoomStop } from './connection';
import { roomLink } from './link';
import { RemoteHalf } from './remote-half';
import { Channel, newSecret, roomKeys, type RoomKeys } from './seal';
import type { GuestMessage, HostMessage } from './wire';

/** A room lives through reloads of the owner's page, but not for longer than this: its link may sit in a chat. */
export const ROOM_MAX_MS = 12 * 60 * 60 * 1000;
const EVERYONE = 0;

export interface RoomStatus {
  readonly state: 'off' | 'connecting' | 'open' | 'retrying' | 'stopped';
  readonly guests: number;
  readonly link: string | null;
  readonly stop?: RoomStop;
}

export interface RoomHostDeps {
  /** Where the relay is, or null while no nunchi-ears is paired. */
  relay(): { url: string; token: string } | null;
  guestLang(): string;
  label(speaker: string): string;
  load(): RoomRecord | null;
  save(record: RoomRecord | null): void;
  onStatus(status: RoomStatus): void;
  onJoin(): void;
  onRetry(id: string): void;
  readonly page: string;
  readonly Socket?: RoomSocketCtor;
}

/** The owner's side of two-phone mode: one room, its guests, and the half they see. */
export class RoomHost {
  readonly half: RemoteHalf;
  private record: RoomRecord | null = null;
  private state: RoomStatus['state'] = 'off';
  private stopReason?: RoomStop;
  private guests: ReadonlySet<number> = new Set();
  private connection?: RoomConnection;
  private channel?: Channel;
  private expiry?: ReturnType<typeof setTimeout>;
  private round = 0; // counts connections, so a slow key derivation cannot revive an old one

  constructor(private readonly deps: RoomHostDeps) {
    this.half = new RemoteHalf(deps.label, (message) => this.send(message, EVERYONE));
  }

  get status(): RoomStatus {
    const relay = this.deps.relay();
    const link =
      this.record && relay
        ? roomLink(this.deps.page, { relay: relay.url, secret: this.record.secret, lang: this.deps.guestLang() })
        : null;
    return { state: this.state, guests: this.guests.size, link, ...(this.stopReason && { stop: this.stopReason }) };
  }

  /** Continues a room from before a reload. */
  resume(): void {
    const record = this.deps.load();
    if (!record) return;
    if (expired(record)) return this.deps.save(null);
    const { after } = record;
    this.keep(after === null || this.half.has(after) ? record : { ...record, after: this.half.newest });
    this.connect();
  }

  /** Opens a room, or tries again with the one there is. */
  open(): void {
    if (this.state !== 'off' && this.state !== 'stopped') return;
    if (!this.record) this.keep({ secret: newSecret(), openedAt: Date.now(), after: this.half.newest });
    this.connect();
  }

  /** A new sentence must not join this message: guests do not see it. */
  isBeforeRoom(id: string): boolean {
    return this.record?.after === id;
  }

  /** The conversation was cleared, so everything in it from now on is for the guests. */
  cleared(): void {
    if (!this.record) return;
    this.keep({ ...this.record, after: null });
    this.half.open(null);
  }

  /** Closes the room for every phone and forgets its key. */
  end(): void {
    this.connection?.send({ type: 'end' });
    this.halt('off');
    this.keep(null);
    this.report();
  }

  /** The address or token of nunchi-ears changed: the same room moves there, with a new link. */
  relayChanged(): void {
    if (!this.record) return;
    if (this.deps.relay()) this.connect();
    else this.end();
  }

  setVisible(visible: boolean): void {
    if (!this.record) return;
    if (visible && expired(this.record)) return this.end(); // timers sleep with the phone
    if (visible) this.connection?.wake();
    this.send({ type: 'away', away: !visible }, EVERYONE);
  }

  private connect(): void {
    const relay = this.deps.relay();
    const record = this.record;
    this.halt('off');
    if (!relay || !record) return this.report();
    this.state = 'connecting';
    this.half.open(record.after);
    this.expiry = setTimeout(() => this.end(), Math.max(0, record.openedAt + ROOM_MAX_MS - Date.now()));
    this.report();
    const round = this.round;
    void roomKeys(record.secret).then((keys) => {
      if (round === this.round) this.dial(relay, keys);
    });
  }

  private dial(relay: { url: string; token: string }, keys: RoomKeys): void {
    this.channel = new Channel(keys.host, keys.guest);
    this.connection = new RoomConnection(
      relay.url,
      { type: 'host', token: relay.token, room: keys.id },
      {
        onOpen: (answer) => this.onOpen(answer),
        onNotice: (notice) => this.onNotice(notice),
        onSealed: (frame) => void this.onSealed(frame),
        onDown: () => this.update('retrying', []),
        onStop: (reason) => this.onStop(reason),
      },
      this.deps.Socket,
    );
    this.connection.start();
  }

  private onOpen(answer: Raw): void {
    this.update('open', Array.isArray(answer.guests) ? answer.guests.map(Number) : []);
  }

  private onNotice({ type, id, online }: Raw): void {
    if (type !== 'guest' || typeof id !== 'number') return;
    const others = [...this.guests].filter((guest) => guest !== id);
    this.update('open', online === true ? [...others, id] : others);
    if (online === true) this.deps.onJoin();
  }

  private onStop(reason: RoomStop): void {
    this.halt('stopped');
    this.stopReason = reason;
    if (reason === 'ended') this.keep(null);
    this.report();
  }

  /** Whatever a guest sends is only a request: unknown or malformed messages do nothing. */
  private async onSealed(frame: Uint8Array<ArrayBuffer>): Promise<void> {
    const guest = frame[0];
    const message = (await this.channel?.open(frame.subarray(1))) as Partial<GuestMessage> | null | undefined;
    if (!message || guest === undefined) return;
    if (message.type === 'join') this.half.view().forEach((part) => this.send(part, guest));
    if (message.type === 'retry' && typeof message.id === 'string' && this.half.shares(message.id)) this.deps.onRetry(message.id);
  }

  private send(message: HostMessage, to: number): void {
    const { channel, connection } = this;
    if (!channel || !connection || this.guests.size === 0) return;
    void channel.seal(message).then((sealed) => {
      const frame = new Uint8Array(1 + sealed.length);
      frame[0] = to;
      frame.set(sealed, 1);
      connection.sendSealed(frame);
    });
  }

  private keep(record: RoomRecord | null): void {
    this.record = record;
    this.deps.save(record);
  }

  private halt(state: 'off' | 'stopped'): void {
    this.round += 1;
    clearTimeout(this.expiry);
    this.connection?.stop();
    this.connection = undefined;
    this.channel = undefined;
    this.half.close();
    this.guests = new Set();
    this.stopReason = undefined;
    this.state = state;
  }

  private update(state: RoomStatus['state'], guests: readonly number[]): void {
    this.state = state;
    this.guests = new Set(guests);
    this.report();
  }

  private report(): void {
    this.deps.onStatus(this.status);
  }
}

const expired = (record: RoomRecord): boolean => Date.now() - record.openedAt >= ROOM_MAX_MS;
