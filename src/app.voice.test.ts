// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountApp } from './app';
import { DEFAULT_SETTINGS } from './core/storage';
import type { Settings } from './core/types';
import type { AudioInput, EngineEvent, ListenEngine, Segment } from './listen/types';

const encoder = new TextEncoder();
const ok = (text: string) =>
  new Response(
    new ReadableStream({
      start(c) {
        c.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`));
        c.close();
      },
    }),
    { status: 200 },
  );

if (!HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
}

const EARS = { engine: 'ears' as const, earsUrl: 'wss://abc.trycloudflare.com', earsToken: 'tok' };
let root: HTMLElement;
let fetchMock: ReturnType<typeof vi.fn>;
let emit: (e: EngineEvent) => void;
let engines: ListenEngine[];
let interrupt: (reason: string) => void;

function seed(settings: Partial<Settings> = {}) {
  localStorage.setItem('nunchi.settings.v1', JSON.stringify({ ...DEFAULT_SETTINGS, apiKey: 'sk-test', ...EARS, ...settings }));
}
function mount() {
  const input: AudioInput = { sampleRate: 48000, onFrame: () => undefined, onInterrupt: (cb) => (interrupt = cb), stop: vi.fn() };
  mountApp(root, localStorage, {
    openInput: () => Promise.resolve(input),
    createEngine: () => {
      const engine: ListenEngine = { start: (_i, _o, e) => (emit = e), stop: vi.fn() };
      engines.push(engine);
      return engine;
    },
  });
}
const pane = (side: 'a' | 'b') => root.querySelector<HTMLElement>(`.pane[data-side="${side}"]`)!;
const status = (side: 'a' | 'b') => pane(side).querySelector('.pane__listen')!.textContent;
const live = (side: 'a' | 'b') => [...pane(side).querySelectorAll('.pane__live .bubble')];
const bubbles = (side: 'a' | 'b') => [...pane(side).querySelectorAll<HTMLLIElement>('.pane__log .bubble')];
const chipLabels = (side: 'a' | 'b') => bubbles(side).map((b) => b.querySelector('.bubble__speaker')!.textContent);
const listenButton = () => root.querySelector<HTMLButtonElement>('.seam__listen')!;
const flush = () => new Promise((r) => setTimeout(r, 0));
const segment = (over: Partial<Segment>): EngineEvent => ({
  type: 'segment',
  segment: { key: 'S1:1', speaker: 'S1:2', role: 'other', language: 'ko', text: '많이 드세요', final: false, ...over },
});

async function startListening() {
  listenButton().click();
  await flush();
  emit({ type: 'state', state: 'listening' });
}

beforeEach(() => {
  localStorage.clear();
  document.body.replaceChildren();
  root = document.createElement('main');
  document.body.append(root);
  engines = [];
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Listen button', () => {
  it('asks the owner to pick an engine when listening is off in Settings', () => {
    seed({ engine: 'off' });
    mount();
    listenButton().click();
    expect(document.querySelector('dialog')!.open).toBe(true);
    expect(engines).toHaveLength(0);
  });

  it('starts listening and tells both halves, the family in Korean', async () => {
    seed();
    mount();
    await startListening();
    expect(listenButton().getAttribute('aria-pressed')).toBe('true');
    expect(status('a')).toBe('Listening · abc.trycloudflare.com');
    expect(status('b')).toBe('듣고 있어요');
  });

  it('shows a recording mark on both halves while the server records the session', async () => {
    seed();
    mount();
    listenButton().click();
    await flush();
    emit({ type: 'state', state: 'listening', recording: true });
    expect(status('a')).toMatch(/● Recording$/);
    expect(status('b')).toBe('듣고 있어요 · ● 녹음 중');
  });

  it('stops on a second tap', async () => {
    seed();
    mount();
    await startListening();
    listenButton().click();
    expect(engines[0]!.stop).toHaveBeenCalled();
    expect(status('b')).toBe('');
  });

  it('pauses when the page is hidden and resumes on the next tap', async () => {
    seed();
    mount();
    await startListening();
    interrupt('hidden');
    expect(status('a')).toBe('Paused · tap the mic to resume');
    listenButton().click();
    await flush();
    expect(engines).toHaveLength(2);
  });
});

describe('captions', () => {
  it('shows family speech live on both halves, each with its own speaker label', async () => {
    seed();
    mount();
    await startListening();
    emit(segment({}));
    expect(live('a')).toHaveLength(1);
    expect(live('a')[0]!.textContent).toContain('Speaker 2');
    expect(live('a')[0]!.textContent).toContain('많이 드세요');
    expect(live('b')).toHaveLength(1);
    expect(live('b')[0]!.textContent).toContain('화자 2');
    expect(live('b')[0]!.textContent).toContain('많이 드세요');
  });

  it("translates a Korean partial into the owner's half while it is spoken, source under it", async () => {
    seed();
    fetchMock.mockResolvedValueOnce(ok('Please eat a lot.'));
    mount();
    await startListening();
    emit(segment({}));

    await vi.waitFor(() =>
      expect(live('a')[0]!.querySelector('.bubble__text')!.textContent).toBe('Please eat a lot.'),
    );
    expect(live('a')[0]!.querySelector('.bubble__original')!.textContent).toBe('많이 드세요');
    expect(live('b')[0]!.querySelector('.bubble__text')!.textContent).toBe('많이 드세요');
    expect(live('b')[0]!.querySelector('.bubble__original')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetchMock.mock.calls[0]![1].body));
    expect(body.messages.at(-1).content).toBe('[B→English]\n많이 드세요');
  });

  it('translates an English partial into Korean on the family half', async () => {
    seed();
    fetchMock.mockResolvedValueOnce(ok('잘 먹겠습니다'));
    mount();
    await startListening();
    emit(segment({ key: 'S1:5', speaker: 'S1:1', role: 'owner', language: 'en', text: 'Thank you for the food' }));

    await vi.waitFor(() => expect(live('b')[0]!.querySelector('.bubble__text')!.textContent).toBe('잘 먹겠습니다'));
    expect(live('b')[0]!.querySelector('.bubble__original')!.textContent).toBe('Thank you for the food');
    expect(live('a')[0]!.querySelector('.bubble__text')!.textContent).toBe('Thank you for the food');
  });

  it('keeps the live translation in the pending bubble until the final translation arrives', async () => {
    seed();
    let finishFinal!: (response: Response) => void;
    const final = new Promise<Response>((resolve) => (finishFinal = resolve));
    fetchMock.mockResolvedValueOnce(ok('Please eat a lot.')).mockReturnValueOnce(final);
    mount();
    await startListening();
    emit(segment({}));
    await vi.waitFor(() => expect(live('a')[0]!.textContent).toContain('Please eat a lot.'));

    emit(segment({ final: true }));
    expect(live('a')).toHaveLength(0);
    const bubble = bubbles('a').at(-1)!;
    expect(bubble.dataset.status).toBe('pending');
    expect(bubble.querySelector('.bubble__text')!.textContent).toBe('Please eat a lot.');

    finishFinal(ok('Please eat a lot.'));
    await vi.waitFor(() => expect(bubble.dataset.status).toBe('done'));
    expect(bubble.querySelector('.bubble__text')!.textContent).toBe('Please eat a lot.');
  });

  it('does not seed a final that merges into a waiting message', async () => {
    seed();
    fetchMock.mockImplementation(() => new Promise(() => {})); // the first translation never finishes
    mount();
    await startListening();
    emit(segment({ key: 'S1:1', speaker: 'S1:3', text: '내일', final: true }));
    emit(segment({ key: 'S1:2', speaker: 'S1:2', text: '그래서', final: true }));
    await flush();
    expect(bubbles('b')).toHaveLength(2);

    fetchMock.mockResolvedValueOnce(ok('Eat up.'));
    emit(segment({ key: 'S1:3', speaker: 'S1:2', text: '같이 가요' }));
    await vi.waitFor(() => expect(live('a')[0]!.textContent).toContain('Eat up.'));

    emit(segment({ key: 'S1:3', speaker: 'S1:2', text: '같이 가요', final: true }));
    expect(bubbles('b')).toHaveLength(2);
    expect(bubbles('b').at(-1)!.textContent).toContain('그래서 같이 가요');
    expect(bubbles('a')).toHaveLength(2);
    expect(bubbles('a').at(-1)!.textContent).not.toContain('Eat up.');
    expect(bubbles('a').at(-1)!.querySelector('.bubble__text')!.textContent).toBe('Translating…');
  });

  it('does not seed a final whose language differs from the partial it followed', async () => {
    seed();
    let finishFinal!: (response: Response) => void;
    const final = new Promise<Response>((resolve) => (finishFinal = resolve));
    fetchMock.mockResolvedValueOnce(ok('Please eat a lot.')).mockReturnValueOnce(final);
    mount();
    await startListening();
    emit(segment({}));
    await vi.waitFor(() => expect(live('a')[0]!.textContent).toContain('Please eat a lot.'));

    emit(segment({ language: 'en', text: 'Eat a lot', final: true }));
    const bubble = bubbles('b').at(-1)!;
    expect(bubble.dataset.status).toBe('pending');
    expect(bubble.querySelector('.bubble__text')!.textContent).toBe('번역 중이에요…');
    expect(bubble.textContent).not.toContain('Please eat a lot.');

    finishFinal(ok('Eat a lot'));
    await vi.waitFor(() => expect(bubble.dataset.status).toBe('done'));
  });

  it('turns a final segment into a translated message, labelled with the speaker', async () => {
    seed();
    fetchMock.mockImplementation(() => Promise.resolve(ok('Please eat a lot.'))); // the partial and the final
    mount();
    await startListening();
    emit(segment({}));
    emit(segment({ final: true }));

    expect(live('a')).toHaveLength(0);
    await vi.waitFor(() => expect(bubbles('a').at(-1)!.textContent).toContain('Please eat a lot.'));
    expect(bubbles('a').at(-1)!.querySelector('.bubble__speaker')!.textContent).toBe('Speaker 2');
    expect(bubbles('b').at(-1)!.textContent).toContain('많이 드세요');
    expect(bubbles('b').at(-1)!.querySelector('.bubble__speaker')!.textContent).toBe('화자 2');
  });

  it("sends the owner's spoken English to the family in Korean", async () => {
    seed();
    fetchMock.mockResolvedValueOnce(ok('잘 먹겠습니다'));
    mount();
    await startListening();
    emit(segment({ key: 'S1:5', speaker: 'S1:1', role: 'owner', language: 'en', text: 'Thank you for the food', final: true }));
    await vi.waitFor(() => expect(bubbles('b').at(-1)!.textContent).toContain('잘 먹겠습니다'));
    expect(bubbles('a').at(-1)!.textContent).toContain('Thank you for the food');
  });

  it('removes a live caption the engine withdraws from both halves', async () => {
    seed();
    mount();
    await startListening();
    emit(segment({}));
    expect(live('b')).toHaveLength(1);
    emit({ type: 'drop', key: 'S1:1' });
    expect(live('a')).toHaveLength(0);
    expect(live('b')).toHaveLength(0);
  });

  it('clears live captions on both halves when listening stops', async () => {
    seed();
    fetchMock.mockResolvedValueOnce(ok('Please eat a lot.'));
    mount();
    await startListening();
    emit(segment({}));
    await vi.waitFor(() => expect(live('a')[0]!.textContent).toContain('Please eat a lot.'));
    expect(live('b')).toHaveLength(1);

    listenButton().click();
    expect(live('a')).toHaveLength(0);
    expect(live('b')).toHaveLength(0);
  });

  it('merges a speaker\'s next sentence into their message that is still waiting for translation', async () => {
    seed();
    fetchMock.mockImplementation(() => new Promise(() => {})); // the first translation never finishes
    mount();
    await startListening();
    emit(segment({ key: 'S1:1', speaker: 'S1:3', text: '내일', final: true }));
    emit(segment({ key: 'S1:2', speaker: 'S1:2', text: '그래서', final: true }));
    emit(segment({ key: 'S1:3', speaker: 'S1:2', text: '같이 가요', final: true }));
    await flush();
    expect(bubbles('b').map((b) => b.querySelector('.bubble__text')!.textContent)).toEqual(['내일', '그래서 같이 가요']);
  });
});

describe('speaker names', () => {
  it('renames a speaker from their chip, and the name reaches the prompt', async () => {
    seed();
    fetchMock.mockImplementation(() => Promise.resolve(ok('Eat up.')));
    vi.spyOn(window, 'prompt').mockReturnValue('Baba');
    mount();
    await startListening();
    emit(segment({ final: true }));
    await vi.waitFor(() => expect(bubbles('a').at(-1)!.textContent).toContain('Eat up.'));

    bubbles('a').at(-1)!.querySelector<HTMLButtonElement>('.bubble__speaker')!.click();
    expect(bubbles('a').at(-1)!.querySelector('.bubble__speaker')!.textContent).toBe('Baba');

    emit(segment({ key: 'S1:9', text: '또 드세요', final: true }));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const body = JSON.parse(String(fetchMock.mock.calls[1]![1].body));
    expect(body.messages.at(-1).content).toBe('[B:Baba→English]\n또 드세요');
    expect(JSON.parse(localStorage.getItem('nunchi.speakers.v1')!)).toEqual({ 'S1:2': 'Baba' });
  });

  it('names the speaker on both halves for family and owner voice lines, and renames from the owner half', async () => {
    seed();
    fetchMock.mockImplementation(() => Promise.resolve(ok('Eat up.')));
    mount();
    await startListening();
    emit(segment({ key: 'S1:1', speaker: 'S1:2', language: 'ko', text: '많이 드세요', final: true }));
    emit(segment({ key: 'S1:2', speaker: 'S1:3', language: 'en', text: 'Eat a lot', final: true }));
    await vi.waitFor(() => expect(chipLabels('a')).toEqual(['Speaker 2', 'Speaker 3']));

    expect(chipLabels('b')).toEqual(['화자 2', '화자 3']);
    expect(bubbles('b').every((b) => b.querySelector('.bubble__speaker')!.tagName === 'SPAN')).toBe(true);

    vi.spyOn(window, 'prompt').mockReturnValue('Yebin');
    bubbles('a')[1]!.querySelector<HTMLButtonElement>('button.bubble__speaker')!.click();
    expect(chipLabels('a')).toEqual(['Speaker 2', 'Yebin']);
    expect(chipLabels('b')).toEqual(['화자 2', 'Yebin']);
    expect(bubbles('b')[1]!.querySelector('.bubble__speaker')!.tagName).toBe('SPAN');
  });

  it('moves a name to the surviving label when the engine merges two speakers, without overwriting a name', async () => {
    seed();
    localStorage.setItem('nunchi.speakers.v1', JSON.stringify({ 'S1:5': 'Abi', 'S1:7': 'Anne', 'S1:3': 'Baba' }));
    mount();
    await startListening();
    emit({ type: 'speakers', merge: { 'S1:5': 'S1:2', 'S1:7': 'S1:3', 'S1:8': 'S1:4' } });
    emit(segment({ speaker: 'S1:2' }));
    expect(live('a')[0]!.textContent).toContain('Abi');
    expect(JSON.parse(localStorage.getItem('nunchi.speakers.v1')!)).toEqual({
      'S1:5': 'Abi',
      'S1:2': 'Abi',
      'S1:7': 'Anne',
      'S1:3': 'Baba',
    });
  });

  it('keeps names as they are when a merge changes nothing', async () => {
    seed();
    mount();
    await startListening();
    emit({ type: 'speakers', merge: { 'S1:5': 'S1:2' } });
    expect(localStorage.getItem('nunchi.speakers.v1')).toBeNull();
  });

  it('forgets speaker names when the conversation is cleared', async () => {
    seed();
    localStorage.setItem('nunchi.speakers.v1', JSON.stringify({ 'S1:2': 'Baba' }));
    mount();
    root.querySelector<HTMLButtonElement>('.seam__settings')!.click();
    [...document.querySelectorAll('dialog button')].find((b) => b.textContent === 'Clear conversation')!.dispatchEvent(new Event('click'));
    expect(JSON.parse(localStorage.getItem('nunchi.speakers.v1')!)).toEqual({});
  });
});

describe('pairing link', () => {
  it('prefills Settings from the QR link but changes nothing until Save', () => {
    seed({ engine: 'off', earsUrl: '', earsToken: '' });
    history.replaceState(null, '', `/nunchi/#ears=${encodeURIComponent('wss://new.trycloudflare.com')}&token=Tok_1`);
    mount();

    const dialog = document.querySelector('dialog')!;
    expect(dialog.open).toBe(true);
    expect(dialog.textContent).toContain('new.trycloudflare.com');
    expect(location.hash).toBe('');
    expect(JSON.parse(localStorage.getItem('nunchi.settings.v1')!).engine).toBe('off');

    dialog.querySelector('form')!.requestSubmit();
    const saved = JSON.parse(localStorage.getItem('nunchi.settings.v1')!);
    expect([saved.engine, saved.earsUrl, saved.earsToken]).toEqual(['ears', 'wss://new.trycloudflare.com', 'Tok_1']);
    expect(engines).toHaveLength(0); // Listen never starts by itself
  });

  it('fills the address and token when a pairing link is pasted into Settings', () => {
    seed({ engine: 'off', earsUrl: '', earsToken: '' });
    mount();
    root.querySelector<HTMLButtonElement>('.seam__settings')!.click();
    const field = (name: string) => document.querySelector<HTMLInputElement>(`dialog [name="${name}"]`)!;
    field('pairing').value = `https://nunchi-app.github.io/nunchi/#ears=${encodeURIComponent('wss://x.trycloudflare.com')}&token=T2`;
    field('pairing').dispatchEvent(new Event('input'));
    expect([field('earsUrl').value, field('earsToken').value]).toEqual(['wss://x.trycloudflare.com', 'T2']);
    expect(document.querySelector<HTMLSelectElement>('dialog [name="engine"]')!.value).toBe('ears');
  });
});
