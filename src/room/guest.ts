import type { Raw } from '../listen/ears';
import { RoomConnection, type RoomSocketCtor, type RoomStop } from './connection';
import type { RoomLink } from './link';
import { Channel, roomKeys } from './seal';
import type { GuestMessage, HostMessage } from './wire';

/** Failed attempts in a row before the page suggests scanning again: nunchi-ears may have a new address. */
const LOST_AFTER = 5;

/** `waiting`: connected, but the owner's phone is not there. `lost`: still trying, but a new code is likely needed. */
export type GuestStatus = 'connecting' | 'live' | 'reconnecting' | 'waiting' | 'lost' | 'ended';

export interface GuestEvents {
  onStatus(status: GuestStatus): void;
  onMessage(message: HostMessage): void;
}

/** A guest phone's side of a room. It keeps nothing: after every gap it asks for the whole view again. */
export class RoomGuest {
  private connection?: RoomConnection;
  private channel?: Channel;
  private hostOnline = false;
  private failures = 0;
  private connected = false; // at least once

  constructor(
    private readonly link: RoomLink,
    private readonly events: GuestEvents,
    private readonly Socket?: RoomSocketCtor,
  ) {}

  async start(): Promise<void> {
    this.events.onStatus('connecting');
    const keys = await roomKeys(this.link.secret);
    this.channel = new Channel(keys.guest, keys.host);
    this.connection = new RoomConnection(
      this.link.relay,
      { type: 'guest', room: keys.id },
      {
        onOpen: (answer) => this.onOpen(answer),
        onNotice: (notice) => this.onNotice(notice),
        onSealed: (frame) => void this.onSealed(frame),
        onDown: () => this.onDown(),
        onStop: (reason) => this.onStop(reason),
      },
      this.Socket,
    );
    this.connection.start();
  }

  retry(id: string): void {
    this.send({ type: 'retry', id });
  }

  wake(): void {
    this.connection?.wake();
  }

  private onOpen(answer: Raw): void {
    this.failures = 0;
    this.connected = true;
    this.setHost(answer.host === true);
  }

  private onNotice({ type, online }: Raw): void {
    if (type === 'host') this.setHost(online === true);
  }

  private setHost(online: boolean): void {
    this.hostOnline = online;
    if (online) this.send({ type: 'join' });
    else this.events.onStatus('waiting');
  }

  private async onSealed(frame: Uint8Array<ArrayBuffer>): Promise<void> {
    const message = (await this.channel?.open(frame)) as HostMessage | null | undefined;
    if (!message || !this.hostOnline) return; // the connection may have gone while this was opened
    if (message.type === 'away') {
      if (message.away) this.events.onStatus('waiting');
      else this.send({ type: 'join' });
      return;
    }
    if (message.type === 'view') this.events.onStatus('live');
    this.events.onMessage(message);
  }

  private onDown(): void {
    this.hostOnline = false;
    this.failures += 1;
    if (this.failures >= LOST_AFTER) this.events.onStatus('lost');
    else this.events.onStatus(this.connected ? 'reconnecting' : 'connecting');
  }

  private onStop(reason: RoomStop): void {
    this.hostOnline = false;
    this.events.onStatus(reason === 'ended' ? 'ended' : 'lost');
  }

  private send(message: GuestMessage): void {
    void this.channel?.seal(message).then((sealed) => this.connection?.sendSealed(sealed));
  }
}
