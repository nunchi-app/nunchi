import type { SocketLike } from '../listen/socket';
import type { RoomSocketCtor } from './connection';

/** Tests only: nunchi-ears' relay (nunchi-ears/src/nunchi_ears/room.py) in memory, with the same messages and order. */
export class FakeRelay {
  reachable = true;
  phones: FakePhone[] = [];
  host?: FakePhone;
  readonly guests = new Map<number, FakePhone>();
  private room?: string;
  private readonly ended = new Set<string>();
  private last = 0;

  constructor(private readonly token = 'tok') {}

  get Socket(): RoomSocketCtor {
    const connect = (url: string) => new FakePhone(url, this);
    return function (url: string) {
      return connect(url);
    } as unknown as RoomSocketCtor;
  }

  receive(phone: FakePhone, data: string | ArrayBufferView): void {
    if (typeof data !== 'string') return this.forward(phone, new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer));
    const message = JSON.parse(data) as Record<string, unknown>;
    if (message.type === 'host') return this.admitHost(phone, message);
    if (message.type === 'guest') return this.admitGuest(phone, String(message.room));
    if (message.type === 'ping') return phone.hear({ type: 'pong', t: message.t });
    if (message.type === 'end' && phone === this.host) this.end();
  }

  /** The connection is gone, noticed by both ends. */
  cut(phone: FakePhone | undefined): void {
    phone?.close();
    phone?.onclose?.();
  }

  left(phone: FakePhone): void {
    if (phone === this.host) {
      this.host = undefined;
      this.guests.forEach((guest) => guest.hear({ type: 'host', online: false }));
    }
    for (const [id, guest] of this.guests) {
      if (guest !== phone) continue;
      this.guests.delete(id);
      this.host?.hear({ type: 'guest', id, online: false });
    }
  }

  private admitHost(phone: FakePhone, { token, room }: Record<string, unknown>): void {
    const id = String(room);
    if (token !== this.token) return this.refuse(phone, 'auth');
    if (this.ended.has(id)) return this.refuse(phone, 'ended');
    if (this.room !== undefined && this.room !== id) this.end();
    const previous = this.host;
    this.host = phone;
    this.room = id;
    if (previous) this.refuse(previous, 'replaced');
    phone.hear({ type: 'room', guests: [...this.guests.keys()] });
    this.guests.forEach((guest) => guest.hear({ type: 'host', online: true }));
  }

  private admitGuest(phone: FakePhone, room: string): void {
    if (this.ended.has(room)) return this.refuse(phone, 'ended');
    if (room !== this.room) return this.refuse(phone, 'no_room');
    this.last += 1;
    this.guests.set(this.last, phone);
    phone.hear({ type: 'room', host: this.host !== undefined });
    this.host?.hear({ type: 'guest', id: this.last, online: true });
  }

  private forward(phone: FakePhone, frame: Uint8Array<ArrayBuffer>): void {
    if (phone === this.host) {
      const targets = frame[0] === 0 ? [...this.guests.values()] : [this.guests.get(frame[0]!)];
      return targets.forEach((guest) => guest?.hearSealed(frame.slice(1)));
    }
    const id = [...this.guests].find(([, guest]) => guest === phone)?.[0];
    if (id !== undefined) this.host?.hearSealed(Uint8Array.from([id, ...frame]));
  }

  private end(): void {
    const everyone = [...this.guests.values(), ...(this.host ? [this.host] : [])];
    this.guests.clear();
    this.host = undefined;
    if (this.room !== undefined) this.ended.add(this.room);
    this.room = undefined;
    everyone.forEach((phone) => this.refuse(phone, 'ended'));
  }

  private refuse(phone: FakePhone, code: string): void {
    phone.hear({ type: 'error', code, message: code });
    this.cut(phone);
  }
}

export class FakePhone implements SocketLike {
  readyState = 0;
  binaryType = '';
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  /** Every sealed frame this phone received, as the relay saw it. */
  readonly sealed: Uint8Array<ArrayBuffer>[] = [];

  constructor(
    readonly url: string,
    private readonly relay: FakeRelay,
  ) {
    relay.phones.push(this);
    queueMicrotask(() => {
      if (!relay.reachable) return relay.cut(this);
      this.readyState = 1;
      this.onopen?.();
    });
  }

  send(data: string | ArrayBufferView): void {
    if (this.readyState === 1) this.relay.receive(this, data);
  }

  close(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.relay.left(this);
  }

  hear(message: object): void {
    this.onmessage?.({ data: JSON.stringify(message) });
  }

  hearSealed(frame: Uint8Array<ArrayBuffer>): void {
    this.sealed.push(frame);
    this.onmessage?.({ data: frame.buffer });
  }
}
