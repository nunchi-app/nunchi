import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SonioxEngine, type SocketCtor } from './soniox';
import type { AudioInput, EngineEvent } from './types';

const LONG_KEY = 'snx-long-key';
const TEMP_KEY = 'snx_temp_test';
const KEY_URL = 'https://api.soniox.com/v1/auth/temporary-api-key';
const WS_URL = 'wss://stt-rt.soniox.com/transcribe-websocket';

class FakeSocket {
  static all: FakeSocket[] = [];
  static get last(): FakeSocket | undefined {
    return FakeSocket.all.at(-1);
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

  strings() {
    return this.sent.filter((s): s is string => typeof s === 'string');
  }

  json() {
    return this.strings()
      .filter((s) => s !== '')
      .map((s) => JSON.parse(s));
  }

  binary() {
    return this.sent.filter((s) => typeof s !== 'string');
  }
}

const response = (body: unknown = { api_key: TEMP_KEY }, status = 200) =>
  new Response(JSON.stringify(body), { status });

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
let fetchMock: ReturnType<typeof vi.fn>;

function begin(context = '', terms: readonly string[] = []) {
  const { input, push } = fakeInput();
  const engine = new SonioxEngine(LONG_KEY, context, {
    fetch: fetchMock as unknown as typeof fetch,
    Socket: FakeSocket as unknown as SocketCtor,
  });
  engine.start(input, { languages: ['ko', 'en'], maxSpeakers: 5, terms }, (event) => events.push(event));
  return { engine, push };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const micro = async () => {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
};

async function setup(context = '', terms: readonly string[] = []) {
  const started = begin(context, terms);
  await flush();
  const socket = FakeSocket.last!;
  return { ...started, socket };
}

type TokenInput = { is_final?: boolean; speaker?: string; language?: string };

const tok = (text: string, over: TokenInput = {}) => ({
  text,
  is_final: false,
  speaker: '1',
  language: 'ko',
  ...over,
});

const say = (socket: FakeSocket, tokens: object[]) => socket.receive({ tokens });
const segments = () => events.flatMap((e) => (e.type === 'segment' ? [e.segment] : []));
const partials = () => segments().filter((s) => !s.final);
const finals = () => segments().filter((s) => s.final);
const drops = () => events.flatMap((e) => (e.type === 'drop' ? [e.key] : []));
const stopped = () => events.filter((e) => e.type === 'state' && e.state === 'stopped');

beforeEach(() => {
  events = [];
  fetchMock = vi.fn();
  fetchMock.mockImplementation(() => Promise.resolve(response()));
  FakeSocket.all = [];
});
afterEach(() => vi.useRealTimers());

describe('temporary key', () => {
  it('mints a single-use key for one minute with the long key in the header', async () => {
    await setup();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(KEY_URL);
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ Authorization: `Bearer ${LONG_KEY}`, 'Content-Type': 'application/json' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(String(init.body))).toEqual({
      usage_type: 'transcribe_websocket',
      expires_in_seconds: 60,
      single_use: true,
    });
  });

  it.each([401, 403])('%i is an auth failure and nothing else', async (status) => {
    fetchMock.mockResolvedValue(response({ error: 'no' }, status));
    begin();
    await flush();
    expect(events).toEqual([{ type: 'error', kind: 'auth' }]);
    expect(FakeSocket.all).toEqual([]);
  });

  it('treats an answer without a key as a failed connection', async () => {
    fetchMock.mockResolvedValue(response({ api_key: '' }));
    begin();
    await flush();
    expect(events).toEqual([
      { type: 'error', kind: 'connect' },
      { type: 'state', state: 'stopped' },
    ]);
    expect(FakeSocket.all).toEqual([]);
  });

  it('turns a network failure into connect, then stopped', async () => {
    fetchMock.mockRejectedValue(new TypeError('offline'));
    begin();
    await flush();
    expect(events).toEqual([
      { type: 'error', kind: 'connect' },
      { type: 'state', state: 'stopped' },
    ]);
    expect(FakeSocket.all).toEqual([]);
  });

  it('gives up on the key after ten seconds', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(
      (_url: unknown, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    begin();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(events).toEqual([
      { type: 'error', kind: 'connect' },
      { type: 'state', state: 'stopped' },
    ]);
  });

  it('opens no socket when stopped while the key is on its way', async () => {
    vi.useFakeTimers();
    let release!: (value: Response) => void;
    fetchMock.mockReturnValue(new Promise((resolve) => (release = resolve)));
    const { engine } = begin();
    engine.stop();
    release(response());
    await micro();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(FakeSocket.all).toEqual([]);
    expect(events).toEqual([]);
  });
});

describe('stream', () => {
  it('opens the websocket with the temporary key as its protocol list', async () => {
    const { socket } = await setup();
    expect(socket.url).toBe(WS_URL);
    expect(socket.protocols).toEqual(['soniox-api-key', TEMP_KEY]);
  });

  it('sends the configuration with the native sample rate and the trimmed scene', async () => {
    const { socket } = await setup('  Dinner with my partner parents  ');
    socket.open();
    expect(socket.json()[0]).toEqual({
      model: 'stt-rt-v6',
      audio_format: 'pcm_s16le',
      sample_rate: 48000,
      num_channels: 1,
      language_hints: ['ko', 'en'],
      enable_language_identification: true,
      enable_speaker_diarization: true,
      enable_endpoint_detection: true,
      max_endpoint_delay_ms: 1000,
      context: { text: 'Dinner with my partner parents' },
    });
  });

  it('leaves the context out when the scene is blank', async () => {
    const { socket } = await setup('   ');
    socket.open();
    expect(socket.json()[0]).not.toHaveProperty('context');
  });

  it('sends the word list pieces as context terms beside the scene', async () => {
    const { socket } = await setup('Dinner with my partner parents', ['Yebin', '예빈']);
    socket.open();
    expect(socket.json()[0].context).toEqual({ text: 'Dinner with my partner parents', terms: ['Yebin', '예빈'] });
  });

  it('sends context terms even when the scene is blank', async () => {
    const { socket } = await setup('  ', ['김치']);
    socket.open();
    expect(socket.json()[0].context).toEqual({ terms: ['김치'] });
  });

  it('sends audio frames only once the socket is open', async () => {
    const { socket, push } = await setup();
    push(new Int16Array([1, 2]));
    expect(socket.binary()).toHaveLength(0);
    socket.open();
    push(new Int16Array([3, 4]));
    expect(socket.binary()).toHaveLength(1);
  });

  it('reports listening on the first response without an error, only once', async () => {
    const { socket } = await setup();
    socket.open();
    socket.receive({ tokens: [] });
    socket.receive({ tokens: [] });
    expect(events.filter((e) => e.type === 'state')).toEqual([{ type: 'state', state: 'listening' }]);
  });

  it('reports a close it did not ask for as stopped', async () => {
    const { socket } = await setup();
    socket.open();
    socket.close();
    expect(stopped()).toHaveLength(1);
  });

  it('closes and reports stopped when the server finishes on its own', async () => {
    const { socket } = await setup();
    socket.open();
    socket.receive({ finished: true });
    expect(socket.closed).toBe(true);
    expect(stopped()).toHaveLength(1);
  });

  it('ignores malformed frames', async () => {
    const { socket } = await setup();
    socket.open();
    socket.onmessage?.({ data: '{oops' });
    socket.onmessage?.({ data: new ArrayBuffer(2) });
    expect(events).toEqual([]);
  });
});

describe('tokens', () => {
  it('shows finals plus the provisional tail, replacing the tail each response', async () => {
    const { socket } = await setup();
    socket.open();
    say(socket, [tok('안녕', { is_final: true }), tok('하세요')]);
    expect(partials()).toEqual([expect.objectContaining({ text: '안녕하세요', final: false })]);

    say(socket, [tok('하세요', { is_final: true }), tok('!')]);
    expect(partials().at(-1)).toMatchObject({ text: '안녕하세요!', final: false });
  });

  it('closes on <end> and opens the next utterance under a new key', async () => {
    const { socket } = await setup();
    socket.open();
    say(socket, [tok('안녕', { is_final: true }), tok('<end>'), tok('또')]);
    expect(finals()[0]).toMatchObject({ text: '안녕', final: true });
    expect(partials()[0]).toMatchObject({ text: '또', final: false });
    expect(partials()[0]!.key).not.toBe(finals()[0]!.key);
  });

  it('never shows <fin> and never counts it', async () => {
    const { socket } = await setup();
    socket.open();
    say(socket, [tok('안녕', { is_final: true }), tok('<fin>', { is_final: true }), tok('<fin>')]);
    expect(partials().at(-1)!.text).toBe('안녕');
  });

  it('closes the utterance when a final switches speaker', async () => {
    const { socket } = await setup();
    socket.open();
    say(socket, [tok('안녕', { is_final: true, speaker: '1' })]);
    say(socket, [tok('네', { is_final: true, speaker: '2' })]);
    expect(finals()).toHaveLength(1);
    expect(finals()[0]).toMatchObject({ text: '안녕' });
    expect(finals()[0]!.speaker).toMatch(/:1$/);
    expect(partials().at(-1)).toMatchObject({ text: '네' });
    expect(partials().at(-1)!.speaker).toMatch(/:2$/);
  });

  it("does not show another speaker's non-final tail", async () => {
    const { socket } = await setup();
    socket.open();
    say(socket, [tok('안녕', { is_final: true, speaker: '1' })]);
    events = [];
    say(socket, [tok('네', { speaker: '2' })]);
    expect(events).toEqual([]);

    say(socket, [tok('네', { is_final: true, speaker: '2' })]);
    expect(finals().at(-1)).toMatchObject({ text: '안녕' });
    expect(partials().at(-1)).toMatchObject({ text: '네' });
    expect(partials().at(-1)!.speaker).toMatch(/:2$/);
  });

  it('drops an utterance whose only text was a shown tail', async () => {
    const { socket } = await setup();
    socket.open();
    say(socket, [tok('안', { speaker: '1' })]);
    expect(partials()).toHaveLength(1);
    say(socket, [tok('<end>')]);
    expect(drops()).toEqual([partials()[0]!.key]);
    expect(finals()).toEqual([]);
  });

  it('does not drop an utterance that was never shown', async () => {
    const { socket } = await setup();
    socket.open();
    say(socket, [tok('<end>'), tok('<fin>')]);
    expect(drops()).toEqual([]);
  });

  it('uses the language with the most characters', async () => {
    const { socket } = await setup();
    socket.open();
    say(socket, [
      tok('안녕하세요', { is_final: true, language: 'ko' }),
      tok('hi', { is_final: true, language: 'en' }),
    ]);
    expect(partials().at(-1)!.language).toBe('ko');
    say(socket, [tok('<end>')]);
    expect(finals()[0]!.language).toBe('ko');
  });

  it('coerces a language outside the allowed set to the previous one, else the family language', async () => {
    const { socket } = await setup(); // allowed ['ko', 'en']: ko is the family language
    socket.open();
    say(socket, [tok('감사합니다', { is_final: true, language: 'ja' })]);
    expect(partials().at(-1)!.language).toBe('ko');
    say(socket, [tok('<end>')]);
    expect(finals()[0]!.language).toBe('ko');

    say(socket, [tok('hello', { is_final: true, language: 'en' }), tok('<end>')]);
    say(socket, [tok('bonjour', { is_final: true, language: 'fr' })]);
    expect(partials().at(-1)!.language).toBe('en');
  });

  it('locks the partial language to the finals once they reach eight characters', async () => {
    const { socket } = await setup();
    socket.open();
    say(socket, [tok('abc', { is_final: true, language: 'en' }), tok('안녕하세요', { language: 'ko' })]);
    expect(partials().at(-1)!.language).toBe('ko'); // the tail still outvotes three final characters

    say(socket, [tok('defgh', { is_final: true, language: 'en' }), tok('또', { language: 'ko' })]);
    expect(partials().at(-1)!.language).toBe('en'); // eight final characters lock the tail out
  });

  it('never reuses keys across two engine instances', async () => {
    const first = await setup();
    first.socket.open();
    say(first.socket, [tok('안녕', { is_final: true }), tok('하세요')]);

    const second = await setup();
    second.socket.open();
    say(second.socket, [tok('안녕', { is_final: true }), tok('하세요')]);

    expect(partials()[0]!.key).not.toBe(partials()[1]!.key);
    expect(partials()[0]!.speaker).not.toBe(partials()[1]!.speaker);
    expect(partials()[0]!.key).toMatch(/^soniox:[a-z0-9]+:u1$/);
  });
});

describe('spacing', () => {
  it('trims the leading space a token after an endpoint carries', async () => {
    const { socket } = await setup();
    socket.open();
    say(socket, [tok(' How', { is_final: true, language: 'en' }), tok(' are', { is_final: true, language: 'en' }), tok('<end>', { is_final: true })]);
    expect(finals().at(-1)).toMatchObject({ text: 'How are', final: true });
  });
});

describe('stop', () => {
  it('flushes the open utterance synchronously, then ignores later messages and sends an empty frame', async () => {
    const { engine, socket } = await setup();
    socket.open();
    say(socket, [tok('안녕', { is_final: true }), tok('하세요')]);

    engine.stop();
    expect(finals().at(-1)).toMatchObject({ text: '안녕', final: true });
    expect(socket.strings().at(-1)).toBe('');

    const before = events.length;
    say(socket, [tok('또', { is_final: true })]);
    socket.receive({ tokens: [] });
    expect(events).toHaveLength(before);
  });

  it('drops a shown utterance that never got final text', async () => {
    const { engine, socket } = await setup();
    socket.open();
    say(socket, [tok('하세요')]);
    engine.stop();
    expect(drops()).toEqual([partials()[0]!.key]);
  });

  it('closes the socket when the server says finished after a stop', async () => {
    const { engine, socket } = await setup();
    socket.open();
    engine.stop();
    socket.receive({ finished: true });
    expect(socket.closed).toBe(true);
  });
});

describe('errors', () => {
  it.each([
    ['unauthenticated', 'auth'],
    ['permission_denied', 'auth'],
    ['organization_balance_exhausted', 'quota'],
    ['limit_exceeded', 'quota'],
    ['max_concurrent_connections_reached', 'quota'],
    ['max_duration_reached', 'quota'],
    ['invalid_request', 'engine'],
  ] as const)('maps %s to %s', async (type, kind) => {
    const { socket } = await setup();
    socket.open();
    socket.receive({ error_type: type, error_message: 'boom' });
    expect(events).toContainEqual({ type: 'error', kind, detail: 'boom' });
    expect(events.some((e) => e.type === 'state' && e.state === 'listening')).toBe(false);
    expect(socket.closed).toBe(true);
    const halts = kind === 'auth' || kind === 'quota';
    expect(stopped()).toHaveLength(halts ? 0 : 1);
  });

  it('reconnects after an expired temporary key instead of halting', async () => {
    const { socket } = await setup();
    socket.open();
    socket.receive({ error_type: 'temp_api_key_session_expired', error_message: 'expired' });
    expect(events).toContainEqual({ type: 'error', kind: 'engine', detail: 'expired' });
    expect(stopped()).toHaveLength(1);
    expect(socket.closed).toBe(true);
  });
});
