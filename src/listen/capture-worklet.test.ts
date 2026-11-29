import { describe, expect, it, vi } from 'vitest';

describe('capture worklet', () => {
  it('converts float samples to Int16 and posts 60 ms frames', async () => {
    let Processor!: new () => { port: { postMessage: ReturnType<typeof vi.fn> }; process(inputs: Float32Array[][]): boolean };
    vi.stubGlobal('sampleRate', 1000); // 60 samples per frame
    vi.stubGlobal(
      'AudioWorkletProcessor',
      class {
        port = { postMessage: vi.fn() };
      },
    );
    vi.stubGlobal('registerProcessor', (_name: string, ctor: typeof Processor) => (Processor = ctor));
    // @ts-expect-error -- the worklet is plain JS served from public/, without type declarations
    await import('../../public/capture-worklet.js');

    const node = new Processor();
    const samples = new Float32Array(60).fill(0.5);
    samples[0] = -1;
    samples[1] = 2; // clipped
    expect(node.process([[samples.subarray(0, 30)]])).toBe(true);
    expect(node.port.postMessage).not.toHaveBeenCalled();
    node.process([[samples.subarray(30)]]);

    const frame = new Int16Array(node.port.postMessage.mock.calls[0]![0] as ArrayBuffer);
    expect(frame).toHaveLength(60);
    expect([frame[0], frame[1], frame[2]]).toEqual([-32768, 32767, 16383]);
    expect(node.process([[]])).toBe(true); // no input yet
    vi.unstubAllGlobals();
  });
});
