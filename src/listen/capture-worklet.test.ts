import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

describe('capture worklet', () => {
  let Processor!: new (options?: { processorOptions?: { factor: number } }) => {
    port: { postMessage: ReturnType<typeof vi.fn> };
    process(inputs: Float32Array[][]): boolean;
  };

  beforeAll(async () => {
    vi.stubGlobal(
      'AudioWorkletProcessor',
      class {
        port = { postMessage: vi.fn() };
      },
    );
    vi.stubGlobal('registerProcessor', (_name: string, ctor: typeof Processor) => (Processor = ctor));
    // @ts-expect-error -- the worklet is plain JS served from public/, without type declarations
    await import('../../public/capture-worklet.js');
  });

  afterAll(() => vi.unstubAllGlobals());

  const frameOf = (node: InstanceType<typeof Processor>, call = 0) =>
    new Int16Array(node.port.postMessage.mock.calls[call]![0] as ArrayBuffer);

  it('converts float samples to Int16 and posts 60 ms frames', () => {
    vi.stubGlobal('sampleRate', 1000); // 60 samples per frame
    const node = new Processor();
    const samples = new Float32Array(60).fill(0.5);
    samples[0] = -1;
    samples[1] = 2; // clipped
    expect(node.process([[samples.subarray(0, 30)]])).toBe(true);
    expect(node.port.postMessage).not.toHaveBeenCalled();
    node.process([[samples.subarray(30)]]);

    const frame = frameOf(node);
    expect(frame).toHaveLength(60);
    expect([frame[0], frame[1], frame[2]]).toEqual([-32768, 32767, 16383]);
    expect(node.process([[]])).toBe(true); // no input yet

    node.process([[new Float32Array(60).fill(0.25)]]);
    expect(node.port.postMessage).toHaveBeenCalledTimes(2);
    expect(frameOf(node, 1)[0]).toBe(8191); // the next frame starts filling at index 0 again
  });

  it('treats options without processorOptions as no decimation', () => {
    vi.stubGlobal('sampleRate', 1000);
    const node = new Processor({});
    node.process([[new Float32Array(60).fill(0.5)]]);
    expect(frameOf(node)).toHaveLength(60);
  });

  it('decimates by 3 with unity DC gain and one 960-sample frame', () => {
    vi.stubGlobal('sampleRate', 48000);
    const node = new Processor({ processorOptions: { factor: 3 } });
    const samples = new Float32Array(2880).fill(0.5);
    for (let i = 0; i < samples.length; i += 128) node.process([[samples.subarray(i, i + 128)]]);

    expect(node.port.postMessage).toHaveBeenCalledTimes(1);
    const frame = frameOf(node);
    expect(frame).toHaveLength(960);
    for (let i = 40; i < frame.length; i++) expect(Math.abs(frame[i]! - 16383)).toBeLessThanOrEqual(2);
  });

  it('passes 1 kHz and rejects 12 kHz when decimating to 16 kHz', () => {
    vi.stubGlobal('sampleRate', 48000);
    const firstFrame = (hz: number) => {
      const node = new Processor({ processorOptions: { factor: 3 } });
      const samples = new Float32Array(2880);
      for (let i = 0; i < samples.length; i++) samples[i] = 0.5 * Math.sin((2 * Math.PI * hz * i) / 48000);
      for (let i = 0; i < samples.length; i += 128) node.process([[samples.subarray(i, i + 128)]]);
      return frameOf(node);
    };
    const peak = (frame: Int16Array) => Math.max(...frame.subarray(100, 960).map(Math.abs));

    expect(Math.abs(peak(firstFrame(1000)) - 0.5 * 0x7fff)).toBeLessThan(0.03 * 0.5 * 0x7fff);
    expect(peak(firstFrame(12000))).toBeLessThan(0.02 * 0.5 * 0x7fff);
  });

  it('follows the output rate when decimating by 2 from 32 kHz', () => {
    vi.stubGlobal('sampleRate', 32000);
    const node = new Processor({ processorOptions: { factor: 2 } });
    const samples = new Float32Array(1920).fill(0.5);
    for (let i = 0; i < samples.length; i += 128) node.process([[samples.subarray(i, i + 128)]]);

    expect(node.port.postMessage).toHaveBeenCalledTimes(1);
    expect(frameOf(node)).toHaveLength(960);
  });
});
