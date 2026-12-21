import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EarsEngine, PING_MS } from './ears';
import { OPEN_TIMEOUT_MS } from './socket';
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
const start = (terms: readonly string[] = []) => {
  const { input, push } = fakeInput();
  const engine = new EarsEngine('wss://ears.example', 'tok', FakeSocket as never);
  engine.start(input, { languages: ['ko', 'en'], maxSpeakers: 5, terms }, (e) => events.push(e));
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

  it('adds the word list pieces to hello only when the list is not empty', () => {
    const first = start(['Yebin', '예빈']);
    first.socket.open();
    expect(first.socket.json()[0]).toEqual({
      type: 'hello',
      token: 'tok',
      sampleRate: 48000,
      languages: ['ko', 'en'],
      maxSpeakers: 5,
      terms: ['Yebin', '예빈'],
    });

    const second = start([]);
    second.socket.open();
    expect(second.socket.json()[0]).not.toHaveProperty('terms');

    const third = start(['Yebin']);
    third.socket.open();
    expect(third.socket.json()[0].terms).toEqual(['Yebin']);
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

  it('keys a remembered voice by its id and a session voice by its session', () => {
    const { socket } = start();
    socket.open();
    socket.receive({ type: 'ready', session: 'S1' });
    socket.receive({ type: 'segment', id: '12', speaker: 'v3', role: 'other', language: 'ko', text: '네', final: true });
    socket.receive({ type: 'segment', id: '13', speaker: '2', role: 'other', language: 'ko', text: '네', final: true });
    const speakers = events.flatMap((e) => (e.type === 'segment' ? [e.segment.speaker] : []));
    expect(speakers).toEqual(['ears:v3', 'S1:2']);
  });

  it('rekeys both directions of a speaker merge', () => {
    const { socket } = start();
    socket.open();
    socket.receive({ type: 'ready', session: 'S1' });
    socket.receive({ type: 'speakers', merge: { '2': 'v3' } });
    socket.receive({ type: 'speakers', merge: { 'v3': '7' } });
    expect(events).toContainEqual({ type: 'speakers', merge: { 'S1:2': 'ears:v3' } });
    expect(events).toContainEqual({ type: 'speakers', merge: { 'ears:v3': 'S1:7' } });
  });

  it('lists remembered voices from ready, trimming names and dropping bad entries', () => {
    const { socket } = start();
    socket.open();
    socket.receive({
      type: 'ready',
      session: 'S1',
      voices: [
        { id: 'v1', name: ' Yebin ' },
        { id: 'x1', name: 'not a voice' },
        { id: '1', name: 'session label' },
        { id: 'v2', name: '   ' },
        { id: 'v3', name: 7 },
        { id: 'v4', name: 'a'.repeat(25) },
      ],
    });
    expect(events).toContainEqual({ type: 'voices', voices: [{ id: 'v1', name: 'Yebin' }] });
  });

  it('treats an empty voice list as memory available, and no list as no memory', () => {
    const first = start();
    first.socket.open();
    first.socket.receive({ type: 'ready', session: 'S1', voices: [] });
    expect(events).toContainEqual({ type: 'voices', voices: [] });

    events = [];
    const second = start();
    second.socket.open();
    second.socket.receive({ type: 'ready', session: 'S2' });
    expect(events.some((e) => e.type === 'voices')).toBe(false);
  });

  it.each(['too_short', 'full', 'save', 'off'])('passes the voices error %s', (error) => {
    const { socket } = start();
    socket.open();
    socket.receive({ type: 'voices', error });
    expect(events).toContainEqual({ type: 'voices', error });
  });

  it('drops an unknown voices error', () => {
    const { socket } = start();
    socket.open();
    socket.receive({ type: 'voices', error: 'mystery' });
    expect(events.filter((e) => e.type === 'voices')).toEqual([{ type: 'voices' }]);
  });

  it('passes a remembered name through on segments, trimmed, and drops invalid ones', () => {
    const { socket } = start();
    socket.open();
    socket.receive({ type: 'ready', session: 'S1' });
    const segment = (id: string, name: unknown) =>
      socket.receive({ type: 'segment', id, speaker: 'v3', role: 'other', language: 'ko', text: '네', final: true, name });
    segment('1', ' Yebin ');
    segment('2', '   ');
    segment('3', 'a'.repeat(25));
    segment('4', 7);
    const names = events.flatMap((e) => (e.type === 'segment' ? [e.segment.name] : []));
    expect(names).toEqual(['Yebin', undefined, undefined, undefined]);
  });

  it('sends voice control only when ready, with the server label', () => {
    const { engine, socket } = start();
    socket.open();
    engine.control?.({ type: 'remember', speaker: 'S1:2', name: 'Yebin' });
    expect(socket.json()).toHaveLength(1); // the hello alone

    socket.receive({ type: 'ready', session: 'S1' });
    engine.control?.({ type: 'remember', speaker: 'S1:2', name: 'Yebin' });
    engine.control?.({ type: 'rename', speaker: 'ears:v3', name: 'Yebin' });
    engine.control?.({ type: 'forget', speaker: 'ears:v3' });
    expect(socket.json().slice(-3)).toEqual([
      { type: 'remember', speaker: '2', name: 'Yebin' },
      { type: 'rename', speaker: 'v3', name: 'Yebin' },
      { type: 'forget', speaker: 'v3' },
    ]);
  });

  it('sends no voice control after the socket closes', () => {
    const { engine, socket } = start();
    socket.open();
    socket.receive({ type: 'ready', session: 'S1' });
    socket.close();
    engine.control?.({ type: 'forget', speaker: 'ears:v3' });
    expect(socket.json().filter((m) => m.type === 'forget')).toHaveLength(0);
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

describe('a connection that says nothing', () => {
  const stops = () => events.filter((e) => e.type === 'state' && e.state === 'stopped');

  beforeEach(() => vi.useFakeTimers());

  it('gives up on a socket that never opens, once, and ignores whatever it does later', () => {
    const { socket } = start();
    vi.advanceTimersByTime(OPEN_TIMEOUT_MS - 1);
    expect(events).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(stops()).toHaveLength(1);
    expect(socket.closed).toBe(true);

    socket.open();
    socket.receive({ type: 'ready', session: 'S1' });
    vi.advanceTimersByTime(OPEN_TIMEOUT_MS * 10);
    expect(events).toHaveLength(1);
    expect(socket.sent).toEqual([]);
  });

  it('gives up on a socket that opens but never gets ready', () => {
    const { socket } = start();
    socket.open();
    vi.advanceTimersByTime(OPEN_TIMEOUT_MS);
    expect(stops()).toHaveLength(1);
  });

  it('reports nothing after stop(), even if the socket never opened', () => {
    const { engine } = start();
    engine.stop();
    vi.advanceTimersByTime(OPEN_TIMEOUT_MS * 2);
    expect(events).toEqual([]);
  });

  it('gives up after three ping intervals without any message, and stops sending audio', () => {
    const { socket, push } = start();
    socket.open();
    socket.receive({ type: 'ready', session: 'S1' });
    vi.advanceTimersByTime(PING_MS * 3 - 1);
    expect(stops()).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(stops()).toHaveLength(1);
    expect(socket.closed).toBe(true);

    const sent = socket.sent.length;
    push(new Int16Array(4));
    vi.advanceTimersByTime(PING_MS * 5);
    expect(socket.sent).toHaveLength(sent);
    expect(stops()).toHaveLength(1);
  });

  it.each([
    ['a pong', { type: 'pong', t: 1 }],
    ['a caption', { type: 'drop', id: '1' }],
  ])('stays connected as long as %s arrives now and then', (_name, message) => {
    const { socket } = start();
    socket.open();
    socket.receive({ type: 'ready', session: 'S1' });
    for (let i = 0; i < 20; i += 1) {
      vi.advanceTimersByTime(PING_MS * 2);
      socket.receive(message);
    }
    expect(stops()).toHaveLength(0);
    expect(socket.closed).toBe(false);
  });
});
