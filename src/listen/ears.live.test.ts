/**
 * Opt-in end-to-end run through the whole app: real nunchi-ears on this Mac and real DeepSeek.
 *
 *   cd ../nunchi-ears && uv run nunchi-ears          # in another terminal
 *   NUNCHI_EARS_LIVE=1 NUNCHI_EARS_TOKEN=$(cat ~/.config/nunchi-ears/token) npx vitest run src/listen/ears.live.test.ts
 *
 * A dinner clip is built with macOS `say` (two Korean voices, one English), streamed in real time,
 * and each line is timed from its end of speech to its translation being done (design goal §1.4).
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { mountApp } from '../app';
import { DEFAULT_SETTINGS } from '../core/storage';
import type { Message } from '../core/types';
import { EarsEngine } from './ears';
import type { AudioInput } from './types';

const proc = (globalThis as { process?: { env: Record<string, string | undefined>; stdout: { write(s: string): void } } }).process;
const env = proc?.env ?? {};
/** Written straight to stdout: vitest drops console output of a passing test here. */
const report = (text: string) => proc?.stdout.write(`${text}\n`);
const live = env.NUNCHI_EARS_LIVE === '1' && Boolean(env.NUNCHI_EARS_TOKEN && env.DEEPSEEK_API_KEY);
const RATE = 48_000;
const FRAME = RATE * 0.06;
const GAP_S = 1.6;

const LINES = [
  { voice: 'Yuna', side: 'b', text: '어서 와요. 배고프죠? 많이 드세요.' },
  { voice: 'Samantha', side: 'a', text: 'Thank you so much, everything looks delicious.' },
  { voice: 'Eddy', side: 'b', text: '네즈미 씨는 한국 음식 좋아해요?' },
  { voice: 'Samantha', side: 'a', text: 'Yes, I love Korean food, especially kimchi.' },
  { voice: 'Yuna', side: 'b', text: '이 김치는 제가 직접 담갔어요.' },
  { voice: 'Eddy', side: 'b', text: '내일 같이 등산 갈래요?' },
] as const;

/** The PCM samples of a WAV file's data chunk (say writes extra chunks before it). */
function wavSamples(path: string): Int16Array {
  const buf = readFileSync(path);
  let at = 12;
  while (buf.toString('ascii', at, at + 4) !== 'data') at += 8 + buf.readUInt32LE(at + 4);
  const size = buf.readUInt32LE(at + 4);
  return new Int16Array(buf.buffer.slice(buf.byteOffset + at + 8, buf.byteOffset + at + 8 + size));
}

/** The full name of a voice for a locale: `say -v Eddy` picks English Eddy, which reads Hangul as silence. */
function voiceFor(name: string): string {
  const locale = name === 'Samantha' ? 'en_US' : 'ko_KR';
  const line = execFileSync('say', ['-v', '?'], { encoding: 'utf8' })
    .split('\n')
    .find((l) => l.startsWith(`${name} `) && l.includes(locale));
  if (!line) throw new Error(`no ${locale} voice named ${name}; install it in System Settings → Accessibility → Spoken Content`);
  return line.slice(0, line.indexOf(locale)).trim();
}

function buildClip(): { samples: Int16Array; lineEnds: number[] } {
  const dir = mkdtempSync(join(tmpdir(), 'nunchi-clip-'));
  const parts: Int16Array[] = [new Int16Array(RATE)];
  const lineEnds: number[] = [];
  let length = RATE;
  LINES.forEach((line, i) => {
    const file = join(dir, `${i}.wav`);
    execFileSync('say', ['-v', voiceFor(line.voice), '-o', file, `--data-format=LEI16@${RATE}`, line.text]);
    const pcm = wavSamples(file);
    if (pcm.length < RATE / 2) throw new Error(`"${line.text}" came out as ${pcm.length} samples: the voice cannot read it`);
    parts.push(pcm, new Int16Array(RATE * GAP_S));
    length += pcm.length;
    lineEnds.push(length / RATE);
    length += RATE * GAP_S;
  });
  const samples = new Int16Array(length);
  parts.reduce((offset, p) => (samples.set(p, offset), offset + p.length), 0);
  return { samples, lineEnds };
}

/** Plays the clip into the engine in real time, like a microphone would. */
function clipInput(samples: Int16Array, started: (t: number) => void): AudioInput {
  let frame: (f: Int16Array) => void = () => undefined;
  let offset = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  return {
    sampleRate: RATE,
    onFrame(cb) {
      frame = cb;
      if (timer) return;
      started(performance.now());
      timer = setInterval(() => {
        if (offset >= samples.length) return clearInterval(timer);
        frame(samples.slice(offset, offset + FRAME));
        offset += FRAME;
      }, 60);
    },
    onInterrupt: () => undefined,
    stop: () => clearInterval(timer),
  };
}

/**
 * A DOM for the app while WebSocket and Event stay Node's own: under the jsdom test environment the two
 * Event classes clash inside Node's WebSocket. Node's WebSocket also lets the test send the PWA's Origin.
 */
function installDom(): void {
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost:5173/' });
  const { window } = dom;
  Object.assign(globalThis, {
    window,
    document: window.document,
    localStorage: window.localStorage,
    location: window.location,
    history: window.history,
    HTMLElement: window.HTMLElement,
    requestAnimationFrame: (cb: () => void) => setTimeout(cb, 16),
  });
}

class PwaOriginSocket extends WebSocket {
  constructor(url: string) {
    super(url, { headers: { origin: 'http://localhost:5173' } } as unknown as string[]);
  }
}

/** Dice similarity of character bigrams, ignoring spaces and punctuation. */
function similarity(a: string, b: string): number {
  const grams = (t: string) => {
    const clean = t.replace(/[\s\p{P}]/gu, '');
    return Array.from({ length: Math.max(0, clean.length - 1) }, (_, i) => clean.slice(i, i + 2));
  };
  const x = grams(a);
  const y = new Map<string, number>();
  grams(b).forEach((g) => y.set(g, (y.get(g) ?? 0) + 1));
  const shared = x.filter((g) => (y.get(g) ?? 0) > 0 && y.set(g, y.get(g)! - 1)).length;
  return x.length + [...y.values()].length ? (2 * shared) / (x.length + grams(b).length) : 0;
}

/** Each line paired with the first finished message that resembles it. */
function matched(messages: Message[], done: Map<string, number>): Map<number, Message> {
  const pairs = new Map<number, Message>();
  LINES.forEach((line, i) => {
    const hit = messages.find((m) => done.has(m.id) && similarity(line.text, m.text) >= 0.35);
    if (hit) pairs.set(i, hit);
  });
  return pairs;
}

const conversation = (): Message[] => JSON.parse(localStorage.getItem('nunchi.conversation.v1') ?? '[]');
const percentile = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))]!;

describe.skipIf(!live)('live: nunchi-ears + DeepSeek through the app', () => {
  it('captions a spoken dinner with the right sides and speakers, and reports the latency', { timeout: 120_000 }, async () => {
    installDom();
    const { samples, lineEnds } = buildClip();
    localStorage.setItem(
      'nunchi.settings.v1',
      JSON.stringify({ ...DEFAULT_SETTINGS, apiKey: env.DEEPSEEK_API_KEY, engine: 'ears', earsUrl: 'wss://this-mac.local', earsToken: 'x', speaks: ['en'] }),
    );
    let start = 0;
    const root = document.body.appendChild(document.createElement('main'));
    mountApp(root, localStorage, {
      openInput: () => Promise.resolve(clipInput(samples, (t) => (start = t))),
      createEngine: () =>
        new EarsEngine(env.NUNCHI_EARS_URL ?? 'ws://127.0.0.1:8765', env.NUNCHI_EARS_TOKEN!, PwaOriginSocket as never),
    });
    root.querySelector<HTMLButtonElement>('.seam__listen')!.click();

    // Real recognition varies: a line can be split at a pause or misheard, so lines are matched to messages
    // by text similarity rather than by position.
    const doneAt = new Map<string, number>();
    const deadline = performance.now() + (samples.length / RATE + 25) * 1000;
    while (performance.now() < deadline && matched(conversation(), doneAt).size < LINES.length) {
      conversation().forEach((m) => m.status === 'done' && !doneAt.has(m.id) && doneAt.set(m.id, performance.now()));
      await new Promise((r) => setTimeout(r, 50));
    }

    const messages = conversation();
    const byLine = matched(messages, doneAt);
    const latencies = [...byLine].map(([line, m]) => (doneAt.get(m.id)! - start) / 1000 - lineEnds[line]!);
    report(messages.map((m) => `${m.from} ${m.lang} ${m.speaker ?? '-'} | ${m.text} → ${m.translation}`).join('\n'));
    report(`matched ${byLine.size}/${LINES.length} lines; end of speech → translation p50 ${percentile(latencies, 0.5).toFixed(2)} s, p95 ${percentile(latencies, 0.95).toFixed(2)} s`);

    expect(byLine.size).toBeGreaterThanOrEqual(LINES.length - 1);
    [...byLine].forEach(([line, m]) => expect(m.from, LINES[line]!.text).toBe(LINES[line]!.side));
    expect(messages.every((m) => m.status === 'done' && m.translation.trim())).toBe(true);
    const yuna = [0, 4].flatMap((line) => byLine.get(line)?.speaker ?? []);
    expect(new Set(yuna).size).toBe(1);
    expect(percentile(latencies, 0.5)).toBeLessThan(3.5); // goal 2.5 s; headroom for a busy machine
  });
});
