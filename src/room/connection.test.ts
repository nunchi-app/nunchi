import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OPEN_TIMEOUT_MS } from '../listen/socket';
import { RoomConnection } from './connection';

class FakeSocket {
  static all: FakeSocket[] = [];
  static get last() {
    return FakeSocket.all.at(-1)!;
  }
  readyState = 0;
  binaryType = '';
  sent: unknown[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  send(data: unknown) {
    this.sent.push(typeof data === 'string' ? JSON.parse(data) : data);
  }
  close() {
    this.readyState = 3;
  }
  receive(message: object) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  admit() {
    this.readyState = 1;
    this.onopen?.();
    this.receive({ type: 'room', guests: [] });
  }
}

const events = { onOpen: vi.fn(), onNotice: vi.fn(), onSealed: vi.fn(), onDown: vi.fn(), onStop: vi.fn() };
let connection: RoomConnection;
const pings = (socket: FakeSocket) => socket.sent.filter((m) => (m as { type?: string }).type === 'ping').length;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  FakeSocket.all = [];
  connection = new RoomConnection('wss://mac.example/ears', { type: 'guest', room: 'r' }, events, FakeSocket as never);
  connection.start();
});
afterEach(() => {
  connection.stop();
  vi.useRealTimers();
});

describe('RoomConnection', () => {
  it('introduces itself on /room and passes on what it hears', () => {
    FakeSocket.last.admit();
    expect(FakeSocket.last.url).toBe('wss://mac.example/ears/room');
    expect(FakeSocket.last.sent).toEqual([{ type: 'guest', room: 'r' }]);
    expect(events.onOpen).toHaveBeenCalledWith({ type: 'room', guests: [] });
    FakeSocket.last.receive({ type: 'host', online: false });
    FakeSocket.last.receive({ type: 'pong' });
    FakeSocket.last.onmessage?.({ data: 'not json' });
    expect(events.onNotice.mock.calls).toEqual([[{ type: 'host', online: false }]]);
    FakeSocket.last.onmessage?.({ data: Uint8Array.from([1, 2]).buffer });
    expect(events.onSealed).toHaveBeenCalledWith(Uint8Array.from([1, 2]));
  });

  it('sends nothing before the relay let it in, or after the connection is gone', () => {
    connection.sendSealed(Uint8Array.from([1]));
    connection.send({ type: 'end' });
    FakeSocket.last.admit();
    connection.sendSealed(Uint8Array.from([2]));
    FakeSocket.last.readyState = 2;
    connection.sendSealed(Uint8Array.from([3]));
    expect(FakeSocket.last.sent.slice(1)).toEqual([Uint8Array.from([2])]);
  });

  it('never stops trying: 1, 2, 4, then every 8 seconds', () => {
    const waits: number[] = [];
    for (let i = 0; i < 7; i += 1) {
      const before = FakeSocket.all.length;
      FakeSocket.last.onclose?.();
      let waited = 0;
      while (FakeSocket.all.length === before) {
        vi.advanceTimersByTime(500);
        waited += 500;
      }
      waits.push(waited / 1000);
    }
    expect(waits).toEqual([1, 2, 4, 8, 8, 8, 8]);
    expect(events.onDown).toHaveBeenCalledTimes(7);
  });

  it('starts again with short waits once it was connected', () => {
    for (let i = 0; i < 3; i += 1) {
      FakeSocket.last.onclose?.();
      vi.advanceTimersByTime(8_000);
    }
    FakeSocket.last.admit();
    FakeSocket.last.onclose?.();
    const count = FakeSocket.all.length;
    vi.advanceTimersByTime(1_000);
    expect(FakeSocket.all.length).toBe(count + 1);
  });

  it('gives up on an attempt that never opens', () => {
    vi.advanceTimersByTime(OPEN_TIMEOUT_MS - 1);
    expect(events.onDown).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(events.onDown).toHaveBeenCalledTimes(1);
    expect(FakeSocket.all[0]!.readyState).toBe(3);
  });

  it('pings every 15 seconds and notices silence, but not while anything arrives', () => {
    FakeSocket.last.admit();
    for (let i = 0; i < 10; i += 1) {
      vi.advanceTimersByTime(15_000);
      FakeSocket.last.receive({ type: 'pong' });
    }
    expect(pings(FakeSocket.last)).toBe(10);
    expect(events.onDown).not.toHaveBeenCalled();
    vi.advanceTimersByTime(45_000);
    expect(events.onDown).toHaveBeenCalledTimes(1);
  });

  it.each(['auth', 'ended', 'replaced'] as const)('stops for good on %s', (code) => {
    FakeSocket.last.admit();
    FakeSocket.last.receive({ type: 'error', code, message: '' });
    FakeSocket.last.onclose?.();
    vi.advanceTimersByTime(60_000);
    expect(events.onStop).toHaveBeenCalledExactlyOnceWith(code);
    expect(events.onDown).not.toHaveBeenCalled();
    expect(FakeSocket.all.length).toBe(1);
  });

  it('knows a nunchi-ears without a relay by its answer, and tries again after every other refusal', () => {
    for (const [code, message] of [['no_room', ''], ['full', ''], ['bad_request', 'no hello within the time limit']]) {
      FakeSocket.last.receive({ type: 'error', code, message });
      FakeSocket.last.onclose?.();
      vi.advanceTimersByTime(8_000);
    }
    expect(events.onStop).not.toHaveBeenCalled();
    expect(FakeSocket.all.length).toBe(4);
    FakeSocket.last.receive({ type: 'error', code: 'bad_request', message: 'expected hello' });
    expect(events.onStop).toHaveBeenCalledExactlyOnceWith('outdated');
  });

  describe('when the page is visible again', () => {
    it('reconnects at once instead of waiting', () => {
      for (let i = 0; i < 4; i += 1) {
        FakeSocket.last.onclose?.();
        if (i < 3) vi.advanceTimersByTime(8_000);
      }
      const count = FakeSocket.all.length;
      connection.wake();
      expect(FakeSocket.all.length).toBe(count + 1);
      vi.advanceTimersByTime(8_000); // the old wait is cancelled
      expect(FakeSocket.all.length).toBe(count + 1);
    });

    it('replaces an open connection that does not answer within 4 seconds', () => {
      FakeSocket.last.admit();
      connection.wake();
      expect(pings(FakeSocket.last)).toBe(1);
      vi.advanceTimersByTime(3_999);
      expect(events.onDown).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(events.onDown).toHaveBeenCalledTimes(1);
    });

    it('keeps one that answers, and leaves one that is still opening alone', () => {
      connection.wake();
      expect(FakeSocket.all.length).toBe(1);
      FakeSocket.last.admit();
      connection.wake();
      FakeSocket.last.receive({ type: 'pong' });
      vi.advanceTimersByTime(10_000);
      expect(events.onDown).not.toHaveBeenCalled();
    });

    it('does nothing once it was stopped', () => {
      connection.stop();
      connection.wake();
      vi.advanceTimersByTime(60_000);
      expect(FakeSocket.all.length).toBe(1);
    });
  });
});
