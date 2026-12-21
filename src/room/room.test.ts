import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Message, RoomRecord } from '../core/types';
import { FakeRelay } from './fake-relay';
import { RoomGuest, type GuestStatus } from './guest';
import { ROOM_MAX_MS, RoomHost, type RoomStatus } from './host';
import { parseRoomLink, type RoomLink } from './link';
import { SEND_EVERY_MS } from './remote-half';
import { Channel, roomKeys } from './seal';
import type { HostMessage, SharedMessage } from './wire';

const message = (id: string, over: Partial<Message> = {}): Message => ({ id, from: 'a', text: `t${id}`, translation: `tr${id}`, status: 'done', ...over });

let relay: FakeRelay;
let saved: RoomRecord | null;
let statuses: RoomStatus[];
let address: { url: string; token: string } | null;
const joined = vi.fn();
const retried = vi.fn();
let hosts: RoomHost[];
let guests: Phone[];

function host(): RoomHost {
  const room = new RoomHost({
    relay: () => address,
    guestLang: () => 'ko',
    label: (key) => `label ${key}`,
    load: () => saved,
    save: (record) => (saved = record),
    onStatus: (status) => statuses.push(status),
    onJoin: joined,
    onRetry: retried,
    page: 'https://nunchi.example/',
    Socket: relay.Socket,
  });
  hosts.push(room);
  return room;
}

/** A guest phone that remembers what it was told, the way the page would draw it. */
class Phone {
  readonly heard: HostMessage[] = [];
  readonly statuses: GuestStatus[] = [];
  readonly room: RoomGuest;
  constructor(link: RoomLink) {
    this.room = new RoomGuest(link, { onStatus: (s) => this.statuses.push(s), onMessage: (m) => this.heard.push(m) }, relay.Socket);
    guests.push(this);
    void this.room.start();
  }
  get status() {
    return this.statuses.at(-1);
  }
  of<T extends HostMessage['type']>(type: T) {
    return this.heard.filter((m): m is Extract<HostMessage, { type: T }> => m.type === type);
  }
  /** Ids on the screen: the last view with everything after it. */
  get shown(): string[] {
    const from = this.heard.map((m) => m.type).lastIndexOf('view');
    const ids = this.heard.slice(from).flatMap((m) => (m.type === 'messages' ? m.messages.map((x) => x.id) : m.type === 'message' ? [m.message.id] : []));
    return [...new Set(ids)];
  }
}

const linkOf = (room: RoomHost) => parseRoomLink(new URL(room.status.link!).hash)!;
const until = (check: () => void) => vi.waitFor(check, { timeout: 3_000, interval: 5 });
const pause = (ms = 60) => new Promise((r) => setTimeout(r, ms));

async function opened(messages: readonly Message[] = []): Promise<RoomHost> {
  const room = host();
  room.half.configure('ko', 'en');
  room.half.render(messages, new Map());
  room.open();
  await until(() => expect(room.status.state).toBe('open'));
  return room;
}
async function joinedBy(room: RoomHost): Promise<Phone> {
  const phone = new Phone(linkOf(room));
  await until(() => expect(phone.status).toBe('live'));
  return phone;
}

beforeEach(() => {
  vi.clearAllMocks();
  relay = new FakeRelay();
  [saved, statuses, hosts, guests] = [null, [], [], []];
  address = { url: 'wss://mac.example', token: 'tok' };
});
afterEach(() => {
  hosts.forEach((h) => h.end());
  guests.forEach((g) => (g.room as unknown as { connection?: { stop(): void } }).connection?.stop());
});

describe('a room', () => {
  it('shows a guest only what is said after it opened', async () => {
    const room = await opened([message('1'), message('2')]);
    const guest = await joinedBy(room);
    expect(guest.heard).toEqual([{ type: 'view', v: 1, lang: 'ko', other: 'en', listen: null, live: [], count: 0 }]);
    room.half.update(message('2', { translation: 'changed later' }));
    room.half.update(message('3'));
    await until(() => expect(guest.shown).toEqual(['3']));
    const late = await joinedBy(room);
    await until(() => expect(late.shown).toEqual(['3']));
    expect(JSON.stringify(late.heard)).not.toContain('t2');
  });

  it('sends labels, languages and error kinds, but never names, keys or technical details', async () => {
    const room = await opened();
    const guest = await joinedBy(room);
    room.half.update(message('1', { speaker: 'S1:2', lang: 'ko', status: 'error', error: 'server', detail: 'HTTP 500 at api.example' }));
    await until(() => expect(guest.of('message').length).toBe(1));
    expect(guest.of('message')[0]!.message).toEqual({ id: '1', from: 'a', text: 't1', translation: 'tr1', status: 'error', error: 'server', speaker: 'S1:2', label: 'label S1:2', lang: 'ko' });
  });

  it('hides everything from the relay', async () => {
    const room = await opened();
    const guest = await joinedBy(room);
    room.half.update(message('1', { text: 'plain words' }));
    await until(() => expect(guest.shown).toEqual(['1']));
    const seen = relay.phones.flatMap((p) => p.sealed).map((f) => new TextDecoder().decode(f)).join('');
    expect(seen).not.toContain('plain');
    expect(relay.phones.every((p) => !p.url.includes(linkOf(room).secret))).toBe(true);
  });

  it('sends a streaming translation at most ten times a second, and always the last text', async () => {
    const room = await opened();
    const guest = await joinedBy(room);
    const start = Date.now();
    for (let i = 0; Date.now() - start < 450; i += 1) {
      room.half.update(message('1', { status: 'pending', translation: '' }), `word ${i}`);
      await pause(5);
    }
    room.half.update(message('1'));
    await until(() => expect(guest.of('message').at(-1)?.message.status).toBe('done'));
    expect(guest.of('message').at(-1)).not.toHaveProperty('stream');
    const most = Math.ceil((Date.now() - start) / SEND_EVERY_MS) + 1;
    expect(guest.of('message').length).toBeGreaterThan(2);
    expect(guest.of('message').length).toBeLessThanOrEqual(most);
  });

  it('gives a phone that joins mid-sentence the translation so far, the captions and the listening mark', async () => {
    const room = await opened();
    const entry = { key: 'S1:4', own: true, text: '이 김치', lang: 'ko' };
    room.half.update(message('1', { status: 'pending', translation: '' }), 'so far');
    room.half.renderLive([entry]);
    room.half.setListen('듣고 있어요');
    const guest = await joinedBy(room);
    await until(() => expect(guest.of('message').at(-1)?.stream).toBe('so far'));
    expect(guest.of('view')[0]).toMatchObject({ live: [entry], listen: '듣고 있어요', count: 1 });
    room.half.renderLive([]);
    room.half.setListen(null);
    await until(() => expect([guest.of('live').at(-1)?.entries, guest.of('listen').at(-1)?.text]).toEqual([[], null]));
  });

  it('sends at most the last 50 messages, in pieces the relay lets through', async () => {
    const room = await opened();
    room.half.render(Array.from({ length: 60 }, (_, i) => message(String(i), { text: '가'.repeat(2_000), translation: '나'.repeat(2_000) })), new Map());
    const guest = await joinedBy(room);
    await until(() => expect(guest.shown.length).toBe(50));
    expect(guest.shown.at(-1)).toBe('59');
    expect(guest.of('view').at(-1)!.count).toBe(50);
    expect(Math.max(...relay.phones.flatMap((p) => p.sealed.map((f) => f.length)))).toBeLessThan(64 * 1024);
  });

  it('counts the phones, says who joined, and starts nobody’s view for the others', async () => {
    const room = await opened();
    const first = await joinedBy(room);
    await joinedBy(room);
    expect(room.status.guests).toBe(2);
    expect(joined).toHaveBeenCalledTimes(2);
    expect(first.of('view').length).toBe(1);
    relay.cut(relay.guests.get(2));
    await until(() => expect(statuses.some((s, i) => i > 0 && s.guests === 1 && statuses[i - 1]!.guests === 2)).toBe(true));
  });

  it('shows everything again after the conversation was cleared, and nothing from before', async () => {
    const room = await opened([message('old')]);
    const guest = await joinedBy(room);
    room.cleared();
    room.half.render([], new Map());
    room.half.update(message('new'));
    await until(() => expect(guest.shown).toEqual(['new']));
    expect(saved?.after).toBeNull();
  });

  it('shares nothing while the message before the room is missing', async () => {
    const { half } = await opened([message('old'), message('1')]);
    half.open('gone');
    expect([half.view()[0], half.shares('1')]).toEqual([expect.objectContaining({ count: 0 }), false]);
  });

  it('knows the message that new sentences must not join', async () => {
    const room = await opened([message('1'), message('2')]);
    expect(['1', '2', '3'].map((id) => room.isBeforeRoom(id))).toEqual([false, true, false]);
    room.end();
    expect(room.isBeforeRoom('2')).toBe(false);
  });
});

describe('when a connection breaks', () => {
  it('brings a guest back with everything it missed', async () => {
    const room = await opened();
    const guest = await joinedBy(room);
    relay.cut(relay.guests.get(1));
    await until(() => expect(guest.status).toBe('reconnecting'));
    room.half.update(message('missed'));
    await until(() => expect(guest.status).toBe('live'));
    await until(() => expect(guest.shown).toEqual(['missed']));
  });

  it('keeps guests waiting while the owner’s phone is gone, and catches them up', async () => {
    const room = await opened();
    const guest = await joinedBy(room);
    relay.cut(relay.host);
    await until(() => expect(guest.status).toBe('waiting'));
    expect(room.status).toMatchObject({ state: 'retrying', guests: 0 });
    room.half.update(message('meanwhile'));
    await until(() => expect(guest.shown).toEqual(['meanwhile']));
    expect(guest.status).toBe('live');
  });

  it('continues the same room after the owner’s page reloads, with the same link', async () => {
    const messages = [message('old'), message('1')];
    const before = await opened([messages[0]!]);
    before.half.update(messages[1]!);
    const guest = await joinedBy(before);
    const link = before.status.link;
    relay.cut(relay.host);
    (before as unknown as { connection: { stop(): void } }).connection.stop(); // the page is gone
    const after = host();
    after.half.configure('ko', 'en');
    after.half.render(messages, new Map());
    after.resume();
    await until(() => expect(guest.of('view').length).toBe(2));
    await until(() => expect(guest.shown).toEqual(['1']));
    expect(after.status.link).toBe(link);
  });

  it('shares nothing old when a reloaded page no longer knows where the room began', async () => {
    saved = { secret: 'k'.repeat(43), openedAt: Date.now(), after: 'lost' };
    const room = host();
    room.half.configure('ko', 'en');
    room.half.render([message('1'), message('2')], new Map());
    room.resume();
    await until(() => expect(room.status.state).toBe('open'));
    const guest = await joinedBy(room);
    room.half.update(message('3'));
    await until(() => expect(guest.shown).toEqual(['3']));
  });

  it('tells guests at once when the owner’s phone sleeps, and draws a fresh view when it wakes', async () => {
    const room = await opened();
    const guest = await joinedBy(room);
    room.setVisible(false);
    await until(() => expect(guest.status).toBe('waiting'));
    room.setVisible(true);
    await until(() => expect(guest.status).toBe('live'));
    expect(guest.of('view').length).toBe(2);
  });

  it('suggests a new code after five failed attempts, and still comes back by itself', async () => {
    const room = await opened();
    const guest = await joinedBy(room);
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] });
    relay.reachable = false;
    relay.cut(relay.guests.get(1));
    for (const wait of [1_000, 2_000, 4_000, 8_000]) await vi.advanceTimersByTimeAsync(wait);
    vi.useRealTimers();
    expect(guest.statuses.slice(-5)).toEqual(['reconnecting', 'reconnecting', 'reconnecting', 'reconnecting', 'lost']);
    relay.reachable = true;
    guest.room.wake();
    await until(() => expect(guest.status).toBe('live'));
  });

  it('says connecting, not reconnecting, until the first time it worked', async () => {
    relay.reachable = false;
    const guest = new Phone({ relay: 'wss://mac.example', secret: 'k'.repeat(43), lang: 'ko' });
    await until(() => expect(guest.statuses).toEqual(['connecting', 'connecting']));
  });
});

describe('the end of a room', () => {
  it('ends for every phone, forgets the key, and tells late phones', async () => {
    const room = await opened();
    const link = linkOf(room);
    const guest = await joinedBy(room);
    room.end();
    await until(() => expect(guest.status).toBe('ended'));
    expect([saved, room.status]).toEqual([null, { state: 'off', guests: 0, link: null }]);
    const late = new Phone(link);
    await until(() => expect(late.status).toBe('ended'));
  });

  it('comes by itself after twelve hours, also when the phone slept through it', async () => {
    const room = await opened();
    const guest = await joinedBy(room);
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + ROOM_MAX_MS);
    room.setVisible(true);
    vi.restoreAllMocks();
    await until(() => expect(guest.status).toBe('ended'));
    saved = { secret: 'k'.repeat(43), openedAt: Date.now() - ROOM_MAX_MS, after: null };
    const next = host();
    next.resume();
    expect([saved, next.status.state]).toEqual([null, 'off']);
  });

  it('stops when the relay refuses the token, and tries the same room again on request', async () => {
    address = { url: 'wss://mac.example', token: 'wrong' };
    const room = host();
    room.open();
    await until(() => expect(room.status).toMatchObject({ state: 'stopped', stop: 'auth' }));
    const secret = saved!.secret;
    address = { url: 'wss://mac.example', token: 'tok' };
    room.open();
    await until(() => expect(room.status.state).toBe('open'));
    expect(room.status.stop).toBeUndefined();
    expect(linkOf(room).secret).toBe(secret);
  });

  it('makes a new key when a newer room took over', async () => {
    const first = await opened();
    const secret = saved!.secret;
    saved = null;
    await opened();
    await until(() => expect(first.status).toMatchObject({ state: 'stopped', stop: 'ended', link: null }));
    first.open();
    await until(() => expect(first.status.state).toBe('open'));
    expect(linkOf(first).secret).not.toBe(secret);
  });

  it('moves to a new nunchi-ears address with a new link, and ends when the address is removed', async () => {
    const room = await opened();
    const { secret } = linkOf(room);
    address = { url: 'wss://other.example', token: 'tok' };
    room.relayChanged();
    await until(() => expect(room.status.state).toBe('open'));
    expect(linkOf(room)).toEqual({ relay: 'wss://other.example', secret, lang: 'ko' });
    address = null;
    room.relayChanged();
    expect([saved, room.status]).toEqual([null, { state: 'off', guests: 0, link: null }]);
  });
});

describe('what the owner’s phone accepts', () => {
  /** A phone with the right key and its own ideas. */
  async function rude(room: RoomHost) {
    const link = linkOf(room);
    const keys = await roomKeys(link.secret);
    const channel = new Channel(keys.guest, keys.host);
    const socket = new relay.Socket(`${link.relay}/room`);
    await new Promise<void>((r) => (socket.onopen = r));
    socket.send(JSON.stringify({ type: 'guest', room: keys.id }));
    return { say: async (m: unknown) => socket.send(await channel.seal(m as object)), raw: (bytes: number[]) => socket.send(Uint8Array.from(bytes)) };
  }

  it('retries a shared message only, and ignores everything it does not know', async () => {
    const room = await opened([message('old')]);
    room.half.update(message('1', { status: 'error', error: 'server' }));
    const guest = await rude(room);
    guest.raw([]);
    guest.raw([1, 2, 3]);
    for (const odd of [null, 'join', 5, [], {}, { type: 'say', id: 'x', text: 'hi' }, { type: 'retry' }, { type: 'retry', id: 7 }, { type: 'retry', id: 'old' }, { type: 'retry', id: 'nope' }]) await guest.say(odd);
    await guest.say({ type: 'retry', id: '1' });
    await until(() => expect(retried).toHaveBeenCalled());
    expect(retried.mock.calls).toEqual([['1']]);
    expect(room.status.state).toBe('open');
  });
});

describe('without a room', () => {
  it('sends nothing and opens no connection', async () => {
    const room = host();
    room.half.configure('ko', 'en');
    room.half.update(message('1'));
    room.half.renderLive([]);
    room.setVisible(false);
    room.setVisible(true);
    room.relayChanged();
    room.cleared();
    room.resume();
    await pause();
    expect([relay.phones.length, saved, statuses]).toEqual([0, null, []]);
  });

  it('does no work for the family’s half, before a room and after its end', async () => {
    const room = await opened();
    room.end();
    vi.useFakeTimers();
    for (const half of [room.half, host().half]) {
      half.configure('ko', 'en');
      half.update(message('1'));
      half.renderLive([]);
      half.setListen(null);
    }
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  it('needs an address', () => {
    address = null;
    const room = host();
    room.open();
    expect([relay.phones.length, room.status]).toEqual([0, { state: 'off', guests: 0, link: null }]);
  });
});

it('keeps what the wire carries readable by the page: a shared message is a message', () => {
  const shared: SharedMessage = { id: '1', from: 'a', text: 't', translation: '', status: 'pending' };
  const drawn: Message = shared;
  expect(drawn).toBe(shared);
});
