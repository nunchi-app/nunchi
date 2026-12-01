// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openMicrophone } from './capture';

function fakeAudio(state = 'running', rate = 48000) {
  const track = { stop: vi.fn(), onended: null as (() => void) | null, onmute: null as (() => void) | null };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const port = { onmessage: null as ((e: { data: ArrayBuffer }) => void) | null };
  const contexts: FakeContext[] = [];
  class FakeContext {
    sampleRate = rate;
    state = state;
    onstatechange: (() => void) | null = null;
    audioWorklet = { addModule: vi.fn().mockResolvedValue(undefined) };
    resume = vi.fn(async () => void (this.state = 'running'));
    close = vi.fn().mockResolvedValue(undefined);
    createMediaStreamSource = vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() }));
    constructor() {
      contexts.push(this);
    }
  }
  const getUserMedia = vi.fn().mockResolvedValue(stream);
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  vi.stubGlobal('AudioContext', FakeContext);
  vi.stubGlobal(
    'AudioWorkletNode',
    vi.fn(function (this: { port: typeof port }) {
      this.port = port;
    }),
  );
  return { track, port, contexts, getUserMedia };
}

afterEach(() => vi.unstubAllGlobals());

describe('openMicrophone', () => {
  it('asks for raw far-field audio, with call processing off', async () => {
    const { getUserMedia } = fakeAudio();
    await openMicrophone('/w.js');
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  });

  it('reports 16 kHz at 48 kHz native and passes worklet frames on as Int16', async () => {
    const { port } = fakeAudio();
    const input = await openMicrophone('/w.js');
    const frames: Int16Array[] = [];
    input.onFrame((f) => frames.push(f));
    port.onmessage?.({ data: new Int16Array([1, -1]).buffer });
    expect(input.sampleRate).toBe(16000);
    expect(AudioWorkletNode).toHaveBeenCalledWith(expect.anything(), 'nunchi-capture', {
      numberOfOutputs: 0,
      processorOptions: { factor: 3 },
    });
    expect(Array.from(frames[0]!)).toEqual([1, -1]);
  });

  it('keeps the native rate when it cannot be decimated to 16 kHz', async () => {
    const cases: [number, number, number][] = [
      [44100, 44100, 1],
      [16000, 16000, 1],
      [96000, 16000, 6],
    ];
    for (const [rate, expected, factor] of cases) {
      fakeAudio('running', rate);
      const input = await openMicrophone('/w.js');
      expect(input.sampleRate).toBe(expected);
      expect(AudioWorkletNode).toHaveBeenCalledWith(expect.anything(), 'nunchi-capture', {
        numberOfOutputs: 0,
        processorOptions: { factor },
      });
    }
  });

  it('resumes a suspended context (iOS starts suspended)', async () => {
    const { contexts } = fakeAudio('suspended');
    await openMicrophone('/w.js');
    expect(contexts[0]!.resume).toHaveBeenCalled();
  });

  it('reports interruptions: track ended or muted, or the context leaving running', async () => {
    const { track, contexts } = fakeAudio();
    const input = await openMicrophone('/w.js');
    const reasons: string[] = [];
    input.onInterrupt((r) => reasons.push(r));
    track.onmute?.();
    track.onended?.();
    contexts[0]!.state = 'interrupted';
    contexts[0]!.onstatechange?.();
    expect(reasons).toEqual(['muted', 'ended', 'interrupted']);
  });

  it('stops the microphone and stays quiet about its own shutdown', async () => {
    const { track, contexts } = fakeAudio();
    const input = await openMicrophone('/w.js');
    const reasons: string[] = [];
    input.onInterrupt((r) => reasons.push(r));
    input.stop();
    contexts[0]!.state = 'closed';
    contexts[0]!.onstatechange?.();
    expect(track.stop).toHaveBeenCalled();
    expect(contexts[0]!.close).toHaveBeenCalled();
    expect(reasons).toEqual([]);
  });

  it('releases the microphone when the worklet cannot load', async () => {
    const { track } = fakeAudio();
    vi.stubGlobal(
      'AudioContext',
      class {
        state = 'running';
        audioWorklet = { addModule: vi.fn().mockRejectedValue(new Error('blocked')) };
        close = vi.fn().mockResolvedValue(undefined);
      },
    );
    await expect(openMicrophone('/w.js')).rejects.toThrow('blocked');
    expect(track.stop).toHaveBeenCalled();
  });
});
