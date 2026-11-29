// Dev-only (`npm run dev`, open /?demo): a scripted dinner with live and final segments and canned
// translations, so the listen UI can be checked without a Mac, a microphone or an API key.
// Never part of a production build: main.ts imports it only under import.meta.env.DEV.
import type { AudioInput, EngineEvent, ListenEngine } from './types';

interface Line {
  speaker: string;
  role: 'owner' | 'other';
  language: string;
  text: string;
  translation: string;
}

const SCRIPT: Line[] = [
  { speaker: '2', role: 'other', language: 'ko', text: '어서 와요, 배고프죠? 많이 드세요.', translation: 'Welcome, you must be hungry. Please eat a lot.' },
  { speaker: '1', role: 'owner', language: 'en', text: 'Thank you so much, everything looks delicious.', translation: '정말 감사합니다, 다 너무 맛있어 보여요.' },
  { speaker: '3', role: 'other', language: 'ko', text: '네즈미 씨는 한국 음식 좋아해요?', translation: 'Necmi, do you like Korean food?' },
  { speaker: '2', role: 'other', language: 'ko', text: '이 김치는 제가 직접 담갔어요.', translation: 'I made this kimchi myself.' },
];
const WORD_MS = 260;
const GAP_MS = 1400;

export function demoHooks() {
  seedSettings();
  installFetch(new Map(SCRIPT.map((l) => [l.text, l.translation])));
  return { openInput: () => Promise.resolve(silentInput()), createEngine: scriptedEngine };
}

function seedSettings(): void {
  const key = 'nunchi.settings.v1';
  const saved = JSON.parse(localStorage.getItem(key) ?? '{}');
  localStorage.setItem(key, JSON.stringify({ ...saved, apiKey: 'demo', engine: 'ears', earsUrl: 'wss://demo.nunchi', earsToken: 'demo' }));
}

function installFetch(translations: Map<string, string>): void {
  const encoder = new TextEncoder();
  window.fetch = async (_url, init) => {
    const messages = JSON.parse(String(init?.body)).messages as { content: string }[];
    const spoken = messages.at(-1)!.content.split('\n').slice(1).join('\n');
    const reply = translations.get(spoken) ?? spoken;
    const sse = `data: ${JSON.stringify({ choices: [{ delta: { content: reply } }] })}\n\ndata: [DONE]\n\n`;
    return new Response(new Blob([encoder.encode(sse)]).stream(), { status: 200 });
  };
}

const silentInput = (): AudioInput => ({
  sampleRate: 48000,
  onFrame: () => undefined,
  onInterrupt: () => undefined,
  stop: () => undefined,
});

function scriptedEngine(): ListenEngine {
  const timers: ReturnType<typeof setTimeout>[] = [];
  const at = (ms: number, run: () => void) => timers.push(setTimeout(run, ms));
  return {
    start(_input, _options, emit) {
      at(300, () => emit({ type: 'state', state: 'listening' }));
      SCRIPT.reduce((t, line, i) => schedule(line, i, t, at, emit), 800);
    },
    stop: () => timers.forEach(clearTimeout),
  };
}

function schedule(line: Line, index: number, start: number, at: (ms: number, run: () => void) => void, emit: (e: EngineEvent) => void): number {
  const words = line.text.split(' ');
  const segment = (count: number, final: boolean): EngineEvent => ({
    type: 'segment',
    segment: { key: `demo:${index}`, speaker: `demo:${line.speaker}`, role: line.role, language: line.language, text: words.slice(0, count).join(' '), final },
  });
  words.forEach((_w, i) => at(start + i * WORD_MS, () => emit(segment(i + 1, false))));
  const end = start + words.length * WORD_MS;
  at(end, () => emit(segment(words.length, true)));
  return end + GAP_MS;
}
