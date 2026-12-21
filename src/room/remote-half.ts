import type { Message } from '../core/types';
import type { LiveEntry } from '../listen/present';
import type { Pane } from '../ui/pane';
import { batches, shareMessage, type HostMessage, type SharedMessage } from './wire';

/** The calls the app draws the family's half with. */
export type FamilyHalf = Pick<Pane, 'configure' | 'render' | 'update' | 'renderLive' | 'setListen'>;

export const SEND_EVERY_MS = 100;
export const SHARED_MAX = 50;

/**
 * The family's half on other phones: takes the same calls as the pane on this phone and sends what changed, at most
 * every 100 ms and only the newest state of each thing.
 */
export class RemoteHalf implements FamilyHalf {
  private lang = 'en';
  private other = 'en';
  private messages: readonly Message[] = [];
  private readonly streams = new Map<string, string>();
  private live: readonly LiveEntry[] = [];
  private listen: string | null = null;
  private readonly pending = new Map<string, () => HostMessage[]>();
  private timer?: ReturnType<typeof setTimeout>;
  private on = false;
  private after: string | null = null;

  constructor(
    private readonly label: (speaker: string) => string,
    private readonly send: (message: HostMessage) => void,
  ) {}

  /** Id of the newest message, for `open`. */
  get newest(): string | null {
    return this.messages.at(-1)?.id ?? null;
  }

  has(id: string): boolean {
    return this.messages.some((m) => m.id === id);
  }

  /** Starts sending, without the messages up to and including `after`. */
  open(after: string | null): void {
    this.after = after;
    this.on = true;
  }

  close(): void {
    this.on = false;
    this.pending.clear();
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  configure(lang: string, other: string): void {
    this.lang = lang;
    this.other = other;
    this.queue('view', () => this.view());
  }

  render(messages: readonly Message[], streaming: ReadonlyMap<string, string>): void {
    this.messages = messages;
    this.streams.clear();
    streaming.forEach((text, id) => this.streams.set(id, text));
    this.queue('view', () => this.view());
  }

  update(message: Message, streaming?: string): void {
    this.messages = this.has(message.id) ? this.messages.map((m) => (m.id === message.id ? message : m)) : [...this.messages, message];
    if (streaming === undefined) this.streams.delete(message.id);
    else this.streams.set(message.id, streaming);
    if (this.shares(message.id)) this.queue(`message:${message.id}`, () => this.changed(message.id));
  }

  renderLive(entries: readonly LiveEntry[]): void {
    this.live = entries;
    this.queue('live', () => [{ type: 'live', entries: this.live }]);
  }

  setListen(text: string | null): void {
    this.listen = text;
    this.queue('listen', () => [{ type: 'listen', text: this.listen }]);
  }

  /** Everything a phone needs to draw the half from nothing. */
  view(): HostMessage[] {
    const shared = this.shared().slice(-SHARED_MAX);
    const { lang, other, listen, live } = this;
    return [
      { type: 'view', v: 1, lang, other, listen, live, count: shared.length },
      ...batches(shared.map((m) => this.wire(m))),
      ...shared.flatMap((m) => (this.streams.has(m.id) ? this.changed(m.id) : [])),
    ];
  }

  /** Whether guests can see this message: it was said after the room opened. */
  shares(id: string): boolean {
    return this.shared().some((m) => m.id === id);
  }

  /** When the message `after` is gone, nothing says where the evening began, so nothing is shared. */
  private shared(): readonly Message[] {
    if (this.after === null) return this.messages;
    const start = this.messages.findIndex((m) => m.id === this.after);
    return start < 0 ? [] : this.messages.slice(start + 1);
  }

  private wire(message: Message): SharedMessage {
    return shareMessage(message, message.speaker && this.label(message.speaker));
  }

  private changed(id: string): HostMessage[] {
    const message = this.messages.find((m) => m.id === id);
    const stream = this.streams.get(id);
    return message ? [{ type: 'message', message: this.wire(message), ...(stream !== undefined && { stream }) }] : [];
  }

  private queue(key: string, make: () => HostMessage[]): void {
    if (!this.on) return;
    if (key === 'view') this.pending.clear(); // it holds everything the others would say
    else if (this.pending.has('view')) return;
    this.pending.set(key, make);
    this.timer ??= setTimeout(() => this.flush(), 0);
  }

  private flush(): void {
    this.timer = undefined;
    if (this.pending.size === 0) return;
    const ready = [...this.pending.values()];
    this.pending.clear();
    for (const make of ready) make().forEach((message) => this.send(message));
    this.timer = setTimeout(() => this.flush(), SEND_EVERY_MS);
  }
}
