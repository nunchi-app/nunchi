import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SocketCtor } from './cloud';
import { DeepgramEngine } from './deepgram';
import { OPEN_TIMEOUT_MS } from './socket';
import type { AudioInput, EngineEvent } from './types';

const KEY = 'dg0123456789abcdef';
const WS_URL = 'wss://api.deepgram.com/v1/listen';
const CHECK_URL = 'https://api.deepgram.com/v1/listen?model=nova-3';

class FakeSocket {
  static all: FakeSocket[] = [];
  static get last(): FakeSocket {
    return FakeSocket.all.at(-1)!;
  }
  readyState = 0;
  binaryType = '';
  sent: (string | ArrayBufferView)[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;

  constructor(
    readonly url: string,
    readonly protocols: string[],
  ) {
    FakeSocket.all.push(this);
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
}

type WordInput = { speaker?: number; language?: string; end?: number; punctuated_word?: string };

const word = (text: string, over: WordInput = {}) => ({ word: text, speaker: 0, language: 'ko', end: 1, ...over });

const results = (words: unknown[], isFinal = false) => ({
  type: 'Results',
  is_final: isFinal,
  speech_final: false,
  channel: { alternatives: [{ transcript: '', words }] },
});

let events: EngineEvent[];
let fetchMock: ReturnType<typeof vi.fn>;
let pushFrame: (frame: Int16Array) => void;

function begin(terms: readonly string[] = []) {
  const input: AudioInput = {
    sampleRate: 16000,
    onFrame: (cb) => (pushFrame = cb),
    onInterrupt: () => undefined,
    stop: vi.fn(),
  };
  const engine = new DeepgramEngine(KEY, {
    fetch: fetchMock as unknown as typeof fetch,
    Socket: FakeSocket as unknown as SocketCtor,
  });
  engine.start(input, { languages: ['ko', 'en'], maxSpeakers: 5, terms }, (event) => events.push(event));
  return engine;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

async function setup() {
  const engine = begin();
  await tick();
  const socket = FakeSocket.last;
  socket.open();
  return { engine, socket };
}

const segments = () => events.flatMap((e) => (e.type === 'segment' ? [e.segment] : []));
const partials = () => segments().filter((s) => !s.final);
const finals = () => segments().filter((s) => s.final);
const kinds = () => events.map((e) => (e.type === 'state' ? e.state : e.type === 'error' ? `error:${e.kind}` : e.type));

beforeEach(() => {
  events = [];
  fetchMock = vi.fn(() => Promise.resolve(new Response('', { status: 400 })));
  FakeSocket.all = [];
});
afterEach(() => vi.useRealTimers());

describe('connection', () => {
  it('opens Nova-3 multilingual with the key as the token subprotocol and no request first', async () => {
    begin();
    await tick();
    const socket = FakeSocket.last;
    const url = new URL(socket.url);
    expect(`${url.origin.replace('https', 'wss')}${url.pathname}`).toBe(WS_URL);
    expect(url.searchParams.get('model')).toBe('nova-3');
    expect(url.searchParams.get('language')).toBe('multi');
    expect(url.searchParams.getAll('language_hint')).toEqual(['ko', 'en']);
    expect(url.searchParams.get('encoding')).toBe('linear16');
    expect(url.searchParams.get('sample_rate')).toBe('16000');
    expect(url.searchParams.get('channels')).toBe('1');
    expect(url.searchParams.get('interim_results')).toBe('true');
    expect(url.searchParams.get('endpointing')).toBe('100');
    expect(url.searchParams.get('utterance_end_ms')).toBe('1000');
    expect(url.searchParams.get('diarize')).toBe('true');
    expect(url.searchParams.get('punctuate')).toBe('true');
    expect(url.searchParams.get('mip_opt_out')).toBe('true');
    expect(socket.protocols).toEqual(['token', KEY]);
    expect(socket.binaryType).toBe('arraybuffer');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends each word list piece as a keyterm', async () => {
    begin(['Yebin', '예빈', '냄새', 'smell']);
    await tick();
    const url = new URL(FakeSocket.last.url);
    expect(url.searchParams.getAll('keyterm')).toEqual(['Yebin', '예빈', '냄새', 'smell']);
  });

  it('sends at most the first 20 pieces and at most 300 characters of keyterms', async () => {
    begin(Array.from({ length: 25 }, (_, i) => `w${i}`));
    await tick();
    expect(new URL(FakeSocket.last.url).searchParams.getAll('keyterm')).toHaveLength(20);

    FakeSocket.all = [];
    begin(Array.from({ length: 20 }, () => 'x'.repeat(20)));
    await tick();
    const long = new URL(FakeSocket.last.url).searchParams.getAll('keyterm');
    expect(long).toHaveLength(15);
    expect(long.join('')).toHaveLength(300);

    FakeSocket.all = [];
    begin(['x'.repeat(301)]);
    await tick();
    expect(new URL(FakeSocket.last.url).searchParams.getAll('keyterm')).toEqual([]);
  });

  it('sends audio frames only while the socket is open', async () => {
    begin();
    await tick();
    const socket = FakeSocket.last;
    pushFrame(new Int16Array(4));
    expect(socket.sent).toHaveLength(0);
    socket.open();
    pushFrame(new Int16Array(4));
    expect(socket.sent).toHaveLength(1);
    expect(socket.sent[0]).toBeInstanceOf(Int16Array);
  });

  it('announces listening on the first message, not on open, and only once', async () => {
    const { socket } = await setup();
    expect(kinds()).toEqual([]);
    socket.receive(results([]));
    socket.receive(results([]));
    expect(kinds()).toEqual(['listening']);
  });

  it('ignores messages it does not know', async () => {
    const { socket } = await setup();
    socket.receive({ type: 'SpeechStarted' });
    socket.onmessage?.({ data: 'not json' });
    expect(events).toEqual([]);
  });
});

describe('words', () => {
  it('shows interim words as a trimmed partial with speaker 0 as Speaker 1', async () => {
    const { socket } = await setup();
    socket.receive(results([word('그래서'), word('뭐', { punctuated_word: '뭐?' })]));
    expect(partials().at(-1)).toMatchObject({ text: '그래서 뭐?', final: false, language: 'ko', role: null });
    expect(partials().at(-1)!.speaker).toMatch(/^deepgram:[a-z0-9]+:1$/u);
    expect(partials().at(-1)!.key).toMatch(/^deepgram:[a-z0-9]+:u1$/u);
  });

  it('keeps final words and replaces the interim tail with each message', async () => {
    const { socket } = await setup();
    socket.receive(results([word('so')]));
    socket.receive(results([word('so', { language: 'en' })], true));
    socket.receive(results([word('what', { language: 'en' })]));
    socket.receive(results([word('when', { language: 'en' })]));
    expect(partials().at(-1)!.text).toBe('so when');
    expect(finals()).toEqual([]);
  });

  it('closes the utterance on UtteranceEnd with only its final words', async () => {
    const { socket } = await setup();
    socket.receive(results([word('hello', { language: 'en', end: 0.8 })], true));
    socket.receive({ type: 'UtteranceEnd', channel: [0, 1], last_word_end: 0.8 });
    expect(finals()).toEqual([expect.objectContaining({ text: 'hello', language: 'en', final: true })]);
  });

  it('ignores an UtteranceEnd of -1', async () => {
    const { socket } = await setup();
    socket.receive(results([word('hello', { end: 0.8 })], true));
    socket.receive({ type: 'UtteranceEnd', last_word_end: -1 });
    expect(finals()).toEqual([]);
  });

  it('waits for the final words an early UtteranceEnd refers to, then closes right after them', async () => {
    const { socket } = await setup();
    socket.receive(results([word('밥', { end: 0.5 })], true));
    socket.receive(results([word('먹었어', { end: 1.2 })]));
    socket.receive({ type: 'UtteranceEnd', last_word_end: 1.2 });
    expect(finals()).toEqual([]);

    socket.receive(results([word('먹었어', { end: 1.2 }), word('응', { speaker: 1, end: 3.0 })], true));
    expect(finals()).toEqual([expect.objectContaining({ text: '밥 먹었어', final: true })]);
    expect(partials().at(-1)).toMatchObject({ text: '응' });
    expect(partials().at(-1)!.key).not.toBe(finals()[0]!.key);
  });

  it('starts a new utterance when a final word comes from another speaker', async () => {
    const { socket } = await setup();
    socket.receive(results([word('안녕', { speaker: 0 }), word('hi', { speaker: 1, language: 'en' })], true));
    expect(finals()).toEqual([expect.objectContaining({ text: '안녕', language: 'ko' })]);
    expect(finals()[0]!.speaker).toMatch(/:1$/u);
    expect(partials().at(-1)).toMatchObject({ text: 'hi', language: 'en' });
    expect(partials().at(-1)!.speaker).toMatch(/:2$/u);
  });

  it('strips region suffixes and coerces unknown languages to the allowed set', async () => {
    const { socket } = await setup();
    socket.receive(results([word('okay', { language: 'en-US' })], true));
    socket.receive({ type: 'UtteranceEnd', last_word_end: 1 });
    socket.receive(results([word('merci', { language: 'fr', end: 2 })], true));
    socket.receive({ type: 'UtteranceEnd', last_word_end: 2 });
    expect(finals().map((s) => s.language)).toEqual(['en', 'en']);
  });

  it('skips malformed words and words without text', async () => {
    const { socket } = await setup();
    socket.receive(results([null, { speaker: 0 }, word('네')]));
    socket.receive({ type: 'Results', is_final: false, channel: {} });
    expect(partials().map((s) => s.text)).toEqual(['네']);
  });
});

describe('stop', () => {
  it('flushes the open utterance, sends CloseStream and ignores later results', async () => {
    const { engine, socket } = await setup();
    socket.receive(results([word('안녕')], true));
    socket.receive(results([word('하세요')]));

    engine.stop();
    expect(finals().at(-1)).toMatchObject({ text: '안녕', final: true });
    expect(socket.sent.at(-1)).toBe(JSON.stringify({ type: 'CloseStream' }));

    const before = events.length;
    socket.receive(results([word('또')], true));
    socket.receive({ type: 'Error', description: 'late' });
    expect(events).toHaveLength(before);
  });

  it('closes the socket on Metadata after a stop, or after two seconds', async () => {
    const { engine, socket } = await setup();
    engine.stop();
    socket.receive({ type: 'Metadata', request_id: 'r' });
    expect(socket.closed).toBe(true);

    vi.useFakeTimers();
    const second = await setupWithFakeTimers();
    second.engine.stop();
    expect(second.socket.closed).toBe(false);
    vi.advanceTimersByTime(2_000);
    expect(second.socket.closed).toBe(true);
  });

  it('closes a socket that opens only after stop, without announcing anything', async () => {
    const engine = begin();
    await tick();
    const socket = FakeSocket.last;
    engine.stop();
    socket.open();
    expect(socket.closed).toBe(true);
    expect(kinds()).toEqual([]);
  });
});

async function setupWithFakeTimers() {
  const engine = begin();
  await Promise.resolve();
  await Promise.resolve();
  const socket = FakeSocket.last;
  socket.open();
  return { engine, socket };
}

describe('failures', () => {
  it('reports a Deepgram Error message, keeps the final words, closes and reconnects', async () => {
    const { socket } = await setup();
    socket.receive(results([word('네')], true));
    socket.receive({ type: 'Error', variant: 'x', description: 'bad things', message: 'm' });
    expect(finals().map((s) => s.text)).toEqual(['네']);
    expect(events.filter((e) => e.type === 'error')).toEqual([{ type: 'error', kind: 'engine', detail: 'bad things' }]);
    expect(socket.closed).toBe(true);
    expect(kinds().slice(-2)).toEqual(['error:engine', 'stopped']);
  });

  it('falls back to the message field, then to nothing, for an Error without a description', async () => {
    const first = await setup();
    first.socket.receive({ type: 'Error', variant: 'x', message: 'only message' });
    const second = await setup();
    second.socket.receive({ type: 'Error', variant: 'x' });
    expect(events.flatMap((e) => (e.type === 'error' ? [e.detail] : []))).toEqual(['only message', '']);
  });

  it('keeps the final words when the server closes, then reports stopped', async () => {
    const { socket } = await setup();
    socket.receive(results([word('밥')], true));
    socket.close();
    await tick();
    expect(finals().map((s) => s.text)).toEqual(['밥']);
    expect(kinds().at(-1)).toBe('stopped');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [401, ['error:auth']],
    [403, ['error:auth']],
    [402, ['error:quota']],
    [400, ['error:connect', 'stopped']],
    [500, ['error:connect', 'stopped']],
  ])('asks why a refused handshake failed: %i', async (status, expected) => {
    fetchMock.mockImplementation(() => Promise.resolve(new Response('', { status })));
    begin();
    await tick();
    FakeSocket.last.close();
    await tick();
    expect(kinds()).toEqual(expected);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(CHECK_URL);
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe(`Token ${KEY}`);
  });

  it('reads a failed check request as connect', async () => {
    fetchMock.mockImplementation(() => Promise.reject(new TypeError('offline')));
    begin();
    await tick();
    FakeSocket.last.close();
    await tick();
    expect(kinds()).toEqual(['error:connect', 'stopped']);
  });

  it('emits nothing when stopped during the check, and aborts it', async () => {
    let signal: AbortSignal | undefined;
    fetchMock.mockImplementation((_url: string, init: RequestInit) => {
      signal = init.signal ?? undefined;
      return new Promise(() => undefined);
    });
    const engine = begin();
    await tick();
    FakeSocket.last.close();
    await tick();
    engine.stop();
    await tick();
    expect(signal?.aborted).toBe(true);
    expect(kinds()).toEqual([]);
  });

  it('gives up the check after ten seconds', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    fetchMock.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          signal = init.signal ?? undefined;
          signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );
    begin();
    await Promise.resolve();
    await Promise.resolve();
    FakeSocket.last.close();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(signal?.aborted).toBe(true);
    expect(kinds()).toEqual(['error:connect', 'stopped']);
  });

  it('gives up on a socket that never opens, asks why once, and reconnects', async () => {
    vi.useFakeTimers();
    begin();
    await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS - 1);
    expect(kinds()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(kinds()).toEqual(['error:connect', 'stopped']);
    expect(FakeSocket.last.closed).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    FakeSocket.last.open();
    await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS * 5);
    expect(kinds()).toHaveLength(2);
  });

  it('keeps an open stream that has nothing to say: a quiet room is not a dead connection', async () => {
    vi.useFakeTimers();
    const { socket } = await setupWithFakeTimers();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(socket.closed).toBe(false);
    expect(kinds()).toEqual([]);
  });

  it('reports nothing when stopped before a socket that never opens', async () => {
    vi.useFakeTimers();
    const engine = begin();
    await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS - 1_000);
    engine.stop();
    await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS * 2);
    expect(FakeSocket.last.closed).toBe(true);
    expect(kinds()).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports connect when the socket cannot even be created', async () => {
    const engine = new DeepgramEngine('bad key', {
      fetch: fetchMock as unknown as typeof fetch,
      Socket: class {
        constructor() {
          throw new SyntaxError('invalid subprotocol');
        }
      } as unknown as SocketCtor,
    });
    engine.start(
      { sampleRate: 16000, onFrame: () => undefined, onInterrupt: () => undefined, stop: vi.fn() },
      { languages: ['ko'], maxSpeakers: 2, terms: [] },
      (event) => events.push(event),
    );
    await tick();
    expect(kinds()).toEqual(['error:connect', 'stopped']);
  });
});

describe('edges', () => {
  it('ignores audio that arrives before the socket exists', () => {
    begin();
    expect(() => pushFrame(new Int16Array(4))).not.toThrow();
  });

  it('ignores a Results message without a channel', async () => {
    const { socket } = await setup();
    expect(() => socket.receive({ type: 'Results', is_final: true })).not.toThrow();
    expect(segments()).toEqual([]);
  });

  it('closes a deferred utterance right after the word that ends at last_word_end, same speaker or not', async () => {
    const { socket } = await setup();
    socket.receive(results([word('밥', { end: 0.5 })], true));
    socket.receive(results([word('먹었어', { end: 1.2 })]));
    socket.receive({ type: 'UtteranceEnd', last_word_end: 1.2 });
    socket.receive(results([word('먹었어', { end: 1.2 }), word('그리고', { end: 2.5 })], true));
    expect(finals().map((s) => s.text)).toEqual(['밥 먹었어']);
    expect(partials().at(-1)).toMatchObject({ text: '그리고' });
    expect(partials().at(-1)!.key).not.toBe(finals()[0]!.key);
  });

  it('gives an utterance the first speaker it hears and keeps it for words without one', async () => {
    const { socket } = await setup();
    socket.receive(results([{ word: 'uh', end: 0.2 }, word('hello', { speaker: 1, language: 'en' })]));
    expect(partials().at(-1)!.speaker).toMatch(/:2$/u);
    socket.receive(results([word('so', { speaker: 1, language: 'en' }), { word: 'yes', end: 1 }], true));
    expect(partials().at(-1)!.speaker).toMatch(/:2$/u);
  });

  it('locks a partial to the language of its final words from 8 final characters on', async () => {
    const longTail = [word('안녕하세요안녕하세요', { language: 'ko' })];
    const first = await setup();
    first.socket.receive(results([word('abcdefg', { language: 'en' })], true)); // ' abcdefg': 8 characters
    first.socket.receive(results(longTail));
    expect(partials().at(-1)!.language).toBe('en');

    events = [];
    const second = await setup();
    second.socket.receive(results([word('abcdef', { language: 'en' })], true)); // 7 characters
    second.socket.receive(results(longTail));
    expect(partials().at(-1)!.language).toBe('ko');
  });

  it('keeps the earlier language when two languages have as many characters', async () => {
    const { socket } = await setup();
    socket.receive(results([word('ab', { language: 'en' }), word('가나', { language: 'ko' })], true));
    socket.receive({ type: 'UtteranceEnd', last_word_end: 1 });
    expect(finals().map((s) => s.language)).toEqual(['en']);
  });

  it('shows and drops nothing for an utterance of blank words', async () => {
    const { socket } = await setup();
    socket.receive(results([word('')], true));
    socket.receive({ type: 'UtteranceEnd', last_word_end: 1 });
    expect(kinds()).toEqual(['listening']);
  });
});
