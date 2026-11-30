import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EarsEngine, PING_MS } from './ears';
import type { AudioInput, EngineEvent } from './types';

class FakeSocket {
  static last: FakeSocket;
  readyState = 0;
  binaryType = '';
  sent: (string | ArrayBufferView)[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  constructor(readonly url: string) {
    FakeSocket.last = this;
  }
  send(data: string | ArrayBufferView) {
    this.sent.push(data);
  }
  close() {
    this.closed = true;
    this.readyState = 3;
    this.onclose?.();
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  receive(msg: object) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  json() {
    return this.sent.filter((s): s is string => typeof s === 'string').map((s) => JSON.parse(s));
  }
}

function fakeInput() {
  let frame: (f: Int16Array) => void = () => undefined;
  const input: AudioInput = {
    sampleRate: 48000,
    onFrame: (cb) => (frame = cb),
    onInterrupt: () => undefined,
    stop: vi.fn(),
  };
  return { input, push: (f: Int16Array) => frame(f) };
}

let events: EngineEvent[];
const start = () => {
  const { input, push } = fakeInput();
  const engine = new EarsEngine('wss://ears.example', 'tok', FakeSocket as never);
  engine.start(input, { languages: ['ko', 'en'], maxSpeakers: 5 }, (e) => events.push(e));
  return { engine, socket: FakeSocket.last, push };
};

beforeEach(() => (events = []));
afterEach(() => vi.useRealTimers());

describe('EarsEngine', () => {
  it('says hello with the token, the native sample rate, languages and table size', () => {
    const { socket } = start();
    socket.open();
    expect(socket.url).toBe('wss://ears.example');
    expect(socket.json()[0]).toEqual({ type: 'hello', token: 'tok', sampleRate: 48000, languages: ['ko', 'en'], maxSpeakers: 5 });
  });

  it('sends audio only after the server is ready, and reports listening', () => {
    const { socket, push } = start();
    socket.open();
    push(new Int16Array([1, 2]));
    expect(socket.sent.filter((s) => typeof s !== 'string')).toHaveLength(0);
    socket.receive({ type: 'ready', session: 'S1' });
    push(new Int16Array([3, 4]));
    expect(socket.sent.filter((s) => typeof s !== 'string')).toHaveLength(1);
    expect(events).toContainEqual({ type: 'state', state: 'listening', recording: false });
  });

  it('reports recording when the ready message asks for it', () => {
    const { socket } = start();
    socket.open();
    socket.receive({ type: 'ready', session: 'S1', recording: true });
    expect(events).toContainEqual({ type: 'state', state: 'listening', recording: true });
  });

  it('reports no recording when the ready message leaves it out', () => {
    const { socket } = start();
    socket.open();
    socket.receive({ type: 'ready', session: 'S1' });
    expect(events).toContainEqual({ type: 'state', state: 'listening', recording: false });
  });

  it('keys segments and speakers by session so they never collide across reconnects', () => {
    const { socket } = start();
    socket.open();
    socket.receive({ type: 'ready', session: 'S1' });
    socket.receive({ type: 'segment', id: '12', speaker: '2', role: 'other', language: 'ko', text: '네', final: true });
    socket.receive({ type: 'segment', id: '13', speaker: null, role: null, language: 'en', text: 'ok', final: false });
    expect(events.filter((e) => e.type === 'segment')).toEqual([
      { type: 'segment', segment: { key: 'S1:12', speaker: 'S1:2', role: 'other', language: 'ko', text: '네', final: true } },
      { type: 'segment', segment: { key: 'S1:13', speaker: null, role: null, language: 'en', text: 'ok', final: false } },
    ]);
  });

  it('passes drops and speaker merges on with session keys', () => {
    const { socket } = start();
    socket.open();
    socket.receive({ type: 'ready', session: 'S1' });
    socket.receive({ type: 'drop', id: '12' });
    socket.receive({ type: 'speakers', merge: { '5': '2' } });
    expect(events).toContainEqual({ type: 'drop', key: 'S1:12' });
    expect(events).toContainEqual({ type: 'speakers', merge: { 'S1:5': 'S1:2' } });
  });

  it.each([
    ['auth', 'auth'],
    ['replaced', 'replaced'],
    ['internal', 'engine'],
    ['bad_request', 'engine'],
  ])('maps server error %s to %s', (code, kind) => {
    const { socket } = start();
    socket.open();
    socket.receive({ type: 'error', code, message: 'm' });
    expect(events).toContainEqual({ type: 'error', kind, detail: 'm' });
  });

  it('ignores malformed messages', () => {
    const { socket } = start();
    socket.open();
    socket.onmessage?.({ data: '{oops' });
    socket.receive({ type: 'segment', id: '1', text: 42 });
    socket.onmessage?.({ data: new ArrayBuffer(2) });
    expect(events).toEqual([]);
  });

  it('reports an unexpected close as stopped, but not a close it asked for', () => {
    const first = start();
    first.socket.open();
    first.socket.close();
    expect(events).toContainEqual({ type: 'state', state: 'stopped' });

    events = [];
    const second = start();
    second.socket.open();
    second.engine.stop();
    expect(second.socket.json().at(-1)).toEqual({ type: 'bye' });
    expect(second.socket.closed).toBe(true);
    expect(events).toEqual([]);
  });

  it('pings while connected', () => {
    vi.useFakeTimers();
    const { socket } = start();
    socket.open();
    socket.receive({ type: 'ready', session: 'S1' });
    vi.advanceTimersByTime(PING_MS);
    expect(socket.json().some((m) => m.type === 'ping')).toBe(true);
  });
});
