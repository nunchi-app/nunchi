import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { BACKOFF_MS, ListenController } from './controller';
import { EarsEngine } from './ears';
import { OPEN_TIMEOUT_MS } from './socket';
import type { AudioInput, EngineEvent, ListenEngine, ListenState } from './types';

let emitToApp: (e: EngineEvent) => void;
let engines: { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }[];
let interrupt: (reason: string) => void;
let states: [ListenState, string | undefined][];
let forwarded: EngineEvent[];
let input: AudioInput;
let openInput: Mock<() => Promise<AudioInput>>;

function engineFactory(): ListenEngine {
  const engine = {
    start: vi.fn((_i, _o, emit: (e: EngineEvent) => void) => (emitToApp = emit)),
    stop: vi.fn(),
  };
  engines.push(engine);
  return engine;
}

const controller = () =>
  new ListenController(
    { openInput, createEngine: engineFactory, options: () => ({ languages: ['ko', 'en'], maxSpeakers: 5, terms: [] }) },
    (state, detail) => states.push([state, detail]),
    (e) => forwarded.push(e),
  );
const flush = () => new Promise((r) => setTimeout(r, 0));
const lastState = () => states.at(-1)?.[0];

beforeEach(() => {
  engines = [];
  states = [];
  forwarded = [];
  input = { sampleRate: 48000, onFrame: vi.fn(), onInterrupt: (cb) => (interrupt = cb), stop: vi.fn() };
  openInput = vi.fn<() => Promise<AudioInput>>().mockResolvedValue(input);
});
afterEach(() => vi.useRealTimers());

describe('ListenController', () => {
  it('connects, then listens once the engine is ready, forwarding segments', async () => {
    const c = controller();
    await c.start();
    expect(lastState()).toBe('connecting');
    emitToApp({ type: 'state', state: 'listening' });
    expect(lastState()).toBe('listening');
    const segment = { type: 'segment' as const, segment: { key: 'k', speaker: null, role: null, language: 'ko', text: '네', final: true } };
    emitToApp(segment);
    expect(forwarded).toEqual([segment]);
  });

  it('passes the recording detail while the engine is listening and recording', async () => {
    const c = controller();
    await c.start();
    emitToApp({ type: 'state', state: 'listening', recording: true });
    expect(states.at(-1)).toEqual(['listening', 'recording']);
  });

  it('leaves the detail off while the engine is listening without recording', async () => {
    const c = controller();
    await c.start();
    emitToApp({ type: 'state', state: 'listening' });
    expect(states.at(-1)).toEqual(['listening', undefined]);
  });

  it('reconnects with backoff after an unexpected stop, keeping the microphone', async () => {
    vi.useFakeTimers();
    const c = controller();
    await c.start();
    emitToApp({ type: 'state', state: 'listening' });
    emitToApp({ type: 'state', state: 'stopped' });
    expect(lastState()).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(BACKOFF_MS[0]!);
    expect(engines).toHaveLength(2);
    expect(openInput).toHaveBeenCalledTimes(1);
  });

  it('gives up after the last backoff step', async () => {
    vi.useFakeTimers();
    const c = controller();
    await c.start();
    for (const delay of BACKOFF_MS) {
      emitToApp({ type: 'state', state: 'stopped' });
      await vi.advanceTimersByTimeAsync(delay);
    }
    emitToApp({ type: 'state', state: 'stopped' });
    expect(lastState()).toBe('failed');
    expect(input.stop).toHaveBeenCalled();
  });

  it('retries, then fails instead of waiting forever, when no nunchi-ears socket ever opens', async () => {
    vi.useFakeTimers();
    let sockets = 0;
    class StuckSocket {
      readyState = 0;
      constructor() {
        sockets += 1;
      }
      send() {}
      close() {} // like the iOS bug: no close event either
    }
    const c = new ListenController(
      {
        openInput,
        createEngine: () => new EarsEngine('wss://ears.example', 'tok', StuckSocket as never),
        options: () => ({ languages: ['ko', 'en'], maxSpeakers: 5, terms: [] }),
      },
      (state, detail) => states.push([state, detail]),
      () => undefined,
    );
    await c.start();
    await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS);
    expect(lastState()).toBe('reconnecting');
    const waits = BACKOFF_MS.reduce((sum, ms) => sum + ms, 0);
    await vi.advanceTimersByTimeAsync(waits + OPEN_TIMEOUT_MS * BACKOFF_MS.length);
    expect(states.at(-1)).toEqual(['failed', 'connect']);
    expect(sockets).toBe(BACKOFF_MS.length + 1);
    expect(input.stop).toHaveBeenCalled();
  });

  it('resets the backoff once listening again', async () => {
    vi.useFakeTimers();
    const c = controller();
    await c.start();
    emitToApp({ type: 'state', state: 'stopped' });
    await vi.advanceTimersByTimeAsync(BACKOFF_MS[0]!);
    emitToApp({ type: 'state', state: 'listening' });
    emitToApp({ type: 'state', state: 'stopped' });
    await vi.advanceTimersByTimeAsync(BACKOFF_MS[0]!);
    expect(engines).toHaveLength(3);
  });

  it('fails without retrying on an auth error, and turns off when replaced', async () => {
    const c = controller();
    await c.start();
    emitToApp({ type: 'error', kind: 'auth', detail: 'bad token' });
    expect(states.at(-1)).toEqual(['failed', 'auth']);
    emitToApp({ type: 'state', state: 'stopped' });
    expect(lastState()).toBe('failed');

    const d = controller();
    await d.start();
    emitToApp({ type: 'error', kind: 'replaced' });
    expect(states.at(-1)).toEqual(['off', 'replaced']);
  });

  it('fails without retrying on a quota error, like a rejected key', async () => {
    const c = controller();
    await c.start();
    emitToApp({ type: 'error', kind: 'quota', detail: 'limits' });
    expect(states.at(-1)).toEqual(['failed', 'quota']);
    emitToApp({ type: 'state', state: 'stopped' });
    expect(lastState()).toBe('failed');
  });

  it('fails with "mic" when the microphone cannot be opened', async () => {
    openInput.mockRejectedValueOnce(new Error('NotAllowedError'));
    const c = controller();
    await c.start();
    expect(states.at(-1)).toEqual(['failed', 'mic']);
    expect(engines).toHaveLength(0);
  });

  it('pauses on an interruption and resumes with a fresh microphone and engine', async () => {
    const c = controller();
    await c.start();
    emitToApp({ type: 'state', state: 'listening' });
    interrupt('hidden');
    expect(states.at(-1)).toEqual(['paused', 'hidden']);
    expect(engines[0]!.stop).toHaveBeenCalled();
    expect(input.stop).toHaveBeenCalled();

    await c.resume();
    await flush();
    expect(openInput).toHaveBeenCalledTimes(2);
    expect(engines).toHaveLength(2);
  });

  it('stops everything and never reconnects after stop()', async () => {
    vi.useFakeTimers();
    const c = controller();
    await c.start();
    emitToApp({ type: 'state', state: 'stopped' });
    c.stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(lastState()).toBe('off');
    expect(engines).toHaveLength(1);
  });

  it('ignores start() while already running', async () => {
    const c = controller();
    await c.start();
    await c.start();
    expect(engines).toHaveLength(1);
  });

  it('forwards voice control to an engine that supports it', async () => {
    const control = vi.fn();
    const c = new ListenController(
      {
        openInput,
        createEngine: () => ({ start: vi.fn(), stop: vi.fn(), control }),
        options: () => ({ languages: ['ko', 'en'], maxSpeakers: 5, terms: [] }),
      },
      () => undefined,
      () => undefined,
    );
    await c.start();
    const message = { type: 'remember' as const, speaker: 'S1:2', name: 'Yebin' };
    c.control(message);
    expect(control).toHaveBeenCalledWith(message);
  });

  it('ignores voice control when the engine has no memory', async () => {
    const c = controller();
    await c.start();
    expect(() => c.control({ type: 'forget', speaker: 'ears:v3' })).not.toThrow();
  });

  it('ignores voice control before an engine exists', () => {
    const c = controller();
    expect(() => c.control({ type: 'forget', speaker: 'ears:v3' })).not.toThrow();
  });
});
