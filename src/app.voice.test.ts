// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountApp } from './app';
import { DEFAULT_SETTINGS } from './core/storage';
import type { Settings } from './core/types';
import type { AudioInput, EngineEvent, ListenEngine, ListenOptions, Segment, VoiceControl } from './listen/types';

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

class FakeWs {
  static all: FakeWs[] = [];
  readyState = 0;
  binaryType = '';
  sent: (string | ArrayBufferView)[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(
    readonly url: string,
    readonly protocols: string[],
  ) {
    FakeWs.all.push(this);
  }
  send(data: string | ArrayBufferView) {
    this.sent.push(data);
  }
  close() {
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

const EARS = { engine: 'ears' as const, earsUrl: 'wss://abc.trycloudflare.com', earsToken: 'tok' };
let root: HTMLElement;
let fetchMock: ReturnType<typeof vi.fn>;
let emit: (e: EngineEvent) => void;
let engines: ListenEngine[];
let control = vi.fn<(message: VoiceControl) => void>();
let controlSent: string[];
let interrupt: (reason: string) => void;

function seed(settings: Partial<Settings> = {}) {
  localStorage.setItem('nunchi.settings.v1', JSON.stringify({ ...DEFAULT_SETTINGS, apiKey: 'sk-test', ...EARS, ...settings }));
}
function mount() {
  const input: AudioInput = { sampleRate: 48000, onFrame: () => undefined, onInterrupt: (cb) => (interrupt = cb), stop: vi.fn() };
  controlSent = [];
  mountApp(root, localStorage, {
    openInput: () => Promise.resolve(input),
    createEngine: () => {
      control = vi.fn((message: VoiceControl) => {
        // The same shape EarsEngine puts on the socket, so the test sees the exact JSON.
        const name = message.type === 'forget' ? undefined : message.name;
        const speaker = message.speaker.slice(message.speaker.lastIndexOf(':') + 1);
        controlSent.push(JSON.stringify({ type: message.type, speaker, ...(name && { name }) }));
      });
      const engine: ListenEngine = { start: (_i, _o, e) => (emit = e), stop: vi.fn(), control };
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

const speakerDialog = () => document.querySelector<HTMLDialogElement>('.speaker-dialog')!;
const speakerInput = () => speakerDialog().querySelector<HTMLInputElement>('input[name="name"]')!;
const speakerCheckbox = () => speakerDialog().querySelector<HTMLInputElement>('input[name="remember"]');
const speakerSave = () => speakerDialog().querySelector('form')!.requestSubmit();
const speakerButton = (label: string) =>
  [...speakerDialog().querySelectorAll('button')].find((b) => b.textContent === label)!;

beforeEach(() => {
  localStorage.clear();
  document.body.replaceChildren();
  root = document.createElement('main');
  document.body.append(root);
  engines = [];
  FakeWs.all = [];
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
    mount();
    await startListening();
    emit(segment({ final: true }));
    await vi.waitFor(() => expect(bubbles('a').at(-1)!.textContent).toContain('Eat up.'));

    bubbles('a').at(-1)!.querySelector<HTMLButtonElement>('.bubble__speaker')!.click();
    speakerInput().value = 'Baba';
    speakerSave();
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

    bubbles('a')[1]!.querySelector<HTMLButtonElement>('button.bubble__speaker')!.click();
    speakerInput().value = 'Yebin';
    speakerSave();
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

describe('voice memory', () => {
  const spoken = (speaker: string, over: Partial<Segment> = {}): EngineEvent => ({
    type: 'segment',
    segment: { key: 'S1:1', speaker, role: 'other', language: 'ko', text: '많이 드세요', final: true, ...over },
  });

  it('shows a remembered voice name from a segment on both halves, without storing it on the phone', async () => {
    seed();
    fetchMock.mockImplementation(() => Promise.resolve(ok('Eat up.')));
    mount();
    await startListening();
    emit({ type: 'voices', voices: [] }); // the engine has memory, but nothing remembered yet
    emit(spoken('ears:v3', { name: 'Yebin' }));

    await vi.waitFor(() => expect(chipLabels('a')).toEqual(['Yebin']));
    expect(chipLabels('b')).toEqual(['Yebin']);
    expect(localStorage.getItem('nunchi.speakers.v1')).toBeNull();
  });

  it('names an ears: key from a voices event', async () => {
    seed();
    fetchMock.mockImplementation(() => Promise.resolve(ok('Eat up.')));
    mount();
    await startListening();
    emit({ type: 'voices', voices: [{ id: 'v3', name: 'Yebin' }] });
    emit(spoken('ears:v3'));

    await vi.waitFor(() => expect(chipLabels('a')).toEqual(['Yebin']));
    expect(chipLabels('b')).toEqual(['Yebin']);
  });

  it('uses the remembered name after a remember merge and drops the phone name of the old session label', async () => {
    seed();
    localStorage.setItem('nunchi.speakers.v1', JSON.stringify({ 'S1:2': 'Baba' }));
    fetchMock.mockImplementation(() => Promise.resolve(ok('Eat up.')));
    mount();
    await startListening();
    emit({ type: 'voices', voices: [{ id: 'v3', name: 'Yebin' }] });
    emit({ type: 'speakers', merge: { 'S1:2': 'ears:v3' } });
    emit(spoken('ears:v3'));

    await vi.waitFor(() => expect(chipLabels('a')).toEqual(['Yebin']));
    expect(chipLabels('b')).toEqual(['Yebin']);
    expect(JSON.parse(localStorage.getItem('nunchi.speakers.v1')!)).not.toHaveProperty('S1:2');
  });

  it('starts a forgotten voice on its new session label without a name', async () => {
    seed();
    fetchMock.mockImplementation(() => Promise.resolve(ok('Eat up.')));
    mount();
    await startListening();
    emit({ type: 'voices', voices: [{ id: 'v3', name: 'Yebin' }] });
    emit({ type: 'speakers', merge: { 'ears:v3': 'S1:7' } });
    emit(spoken('S1:7'));
    emit(spoken('ears:v3', { key: 'S1:2', text: '또 드세요' }));

    await vi.waitFor(() => expect(chipLabels('a')).toEqual(['Speaker 7', 'Speaker 3']));
    expect(chipLabels('b')).toEqual(['화자 7', '화자 3']);
  });

  it('keeps remembered names on past bubbles after listening stops', async () => {
    seed();
    fetchMock.mockImplementation(() => Promise.resolve(ok('Eat up.')));
    mount();
    await startListening();
    emit({ type: 'voices', voices: [{ id: 'v3', name: 'Yebin' }] });
    emit(spoken('ears:v3'));
    await vi.waitFor(() => expect(chipLabels('a')).toEqual(['Yebin']));
    await vi.waitFor(() => expect(bubbles('a')[0]!.dataset.status).toBe('done'));

    listenButton().click();
    expect(chipLabels('a')).toEqual(['Yebin']);
    expect(chipLabels('b')).toEqual(['Yebin']);

    await startListening();
    emit(spoken('ears:v3', { key: 'S1:9', text: '또 드세요' }));

    await vi.waitFor(() => expect(chipLabels('a')).toEqual(['Yebin', 'Yebin']));
    expect(chipLabels('b')).toEqual(['Yebin', 'Yebin']);
  });

  it('remembers a session voice from its chip and names it at once', async () => {
    seed();
    fetchMock.mockImplementation(() => Promise.resolve(ok('Eat up.')));
    mount();
    await startListening();
    emit({ type: 'voices', voices: [] }); // the engine has memory
    emit(spoken('S1:2'));
    await vi.waitFor(() => expect(chipLabels('a')).toEqual(['Speaker 2']));

    bubbles('a')[0]!.querySelector<HTMLButtonElement>('button.bubble__speaker')!.click();
    expect(speakerCheckbox()).not.toBeNull();
    speakerCheckbox()!.checked = true;
    speakerCheckbox()!.dispatchEvent(new Event('change'));
    speakerInput().value = 'Yebin';
    speakerSave();

    expect(control).toHaveBeenCalledWith({ type: 'remember', speaker: 'S1:2', name: 'Yebin' });
    expect(controlSent).toEqual(['{"type":"remember","speaker":"2","name":"Yebin"}']);
    expect(chipLabels('a')).toEqual(['Yebin']);
    expect(chipLabels('b')).toEqual(['Yebin']);
  });

  it('has no remember checkbox when the engine has no memory', async () => {
    seed();
    fetchMock.mockImplementation(() => Promise.resolve(ok('Eat up.')));
    mount();
    await startListening();
    emit(spoken('S1:2'));
    await vi.waitFor(() => expect(chipLabels('a')).toEqual(['Speaker 2']));

    bubbles('a')[0]!.querySelector<HTMLButtonElement>('button.bubble__speaker')!.click();
    expect(speakerCheckbox()).toBeNull();
  });

  it('renames a remembered voice from its chip', async () => {
    seed();
    fetchMock.mockImplementation(() => Promise.resolve(ok('Eat up.')));
    mount();
    await startListening();
    emit({ type: 'voices', voices: [{ id: 'v3', name: 'Yebin' }] });
    emit(spoken('ears:v3'));
    await vi.waitFor(() => expect(chipLabels('a')).toEqual(['Yebin']));

    bubbles('a')[0]!.querySelector<HTMLButtonElement>('button.bubble__speaker')!.click();
    speakerInput().value = 'Yebin Kim';
    speakerSave();

    expect(control).toHaveBeenCalledWith({ type: 'rename', speaker: 'ears:v3', name: 'Yebin Kim' });
    expect(controlSent).toEqual(['{"type":"rename","speaker":"v3","name":"Yebin Kim"}']);

    emit({ type: 'voices', voices: [{ id: 'v3', name: 'Yebin Kim' }] });
    expect(chipLabels('a')).toEqual(['Yebin Kim']);
  });

  it('forgets a remembered voice after the owner confirms', async () => {
    seed();
    fetchMock.mockImplementation(() => Promise.resolve(ok('Eat up.')));
    mount();
    await startListening();
    emit({ type: 'voices', voices: [{ id: 'v3', name: 'Yebin' }] });
    emit(spoken('ears:v3'));
    await vi.waitFor(() => expect(chipLabels('a')).toEqual(['Yebin']));

    bubbles('a')[0]!.querySelector<HTMLButtonElement>('button.bubble__speaker')!.click();
    speakerButton('Forget this voice').click();

    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('Yebin'));
    expect(control).toHaveBeenCalledWith({ type: 'forget', speaker: 'ears:v3' });
    expect(controlSent).toEqual(['{"type":"forget","speaker":"v3"}']);
  });

  it('keeps a remembered voice when the owner cancels the confirm', async () => {
    vi.mocked(window.confirm).mockReturnValue(false);
    seed();
    fetchMock.mockImplementation(() => Promise.resolve(ok('Eat up.')));
    mount();
    await startListening();
    emit({ type: 'voices', voices: [{ id: 'v3', name: 'Yebin' }] });
    emit(spoken('ears:v3'));
    await vi.waitFor(() => expect(chipLabels('a')).toEqual(['Yebin']));

    bubbles('a')[0]!.querySelector<HTMLButtonElement>('button.bubble__speaker')!.click();
    speakerButton('Forget this voice').click();

    expect(control).not.toHaveBeenCalled();
  });

  it('shows a voices error in the toast on the owner half', async () => {
    seed();
    mount();
    await startListening();
    emit({ type: 'voices', error: 'full' });

    const toast = pane('a').querySelector<HTMLElement>('.toast')!;
    expect(toast.hidden).toBe(false);
    expect(toast.textContent).toBe('This Mac already remembers 20 voices. Forget one first.');
    expect(pane('b').querySelector<HTMLElement>('.toast')!.hidden).toBe(true);
  });

  it('lists remembered voices in Settings and forgets one from there', async () => {
    seed();
    fetchMock.mockImplementation(() => Promise.resolve(ok('Eat up.')));
    mount();
    await startListening();
    emit({ type: 'voices', voices: [{ id: 'v3', name: 'Yebin' }] });
    root.querySelector<HTMLButtonElement>('.seam__settings')!.click();

    const list = document.querySelector<HTMLElement>('.settings__remembered')!;
    expect(list.hidden).toBe(false);
    expect(list.textContent).toContain('Yebin');

    [...list.querySelectorAll('button')].find((b) => b.textContent === 'Forget this voice')!.click();
    expect(window.confirm).toHaveBeenCalled();
    expect(control).toHaveBeenCalledWith({ type: 'forget', speaker: 'ears:v3' });
  });

  it('keeps voice memory through a listening state, so the remember box still shows', async () => {
    seed();
    fetchMock.mockImplementation(() => Promise.resolve(ok('Eat up.')));
    mount();
    await startListening();
    emit({ type: 'voices', voices: [] }); // the engine has memory
    emit({ type: 'state', state: 'listening' }); // still listening: memory must survive
    emit(spoken('S1:2'));
    await vi.waitFor(() => expect(chipLabels('a')).toEqual(['Speaker 2']));

    bubbles('a')[0]!.querySelector<HTMLButtonElement>('button.bubble__speaker')!.click();
    expect(speakerCheckbox()).not.toBeNull();
  });

  it('leaves the log alone when a speaker merge changes nothing', async () => {
    seed();
    fetchMock.mockImplementation(() => Promise.resolve(ok('Eat up.')));
    mount();
    await startListening();
    emit(spoken('S1:2'));
    await vi.waitFor(() => expect(bubbles('a')[0]!.dataset.status).toBe('done'));
    const chip = bubbles('a')[0]!.querySelector('.bubble__speaker');

    emit({ type: 'speakers', merge: { 'S1:5': 'S1:6' } }); // no name and no remembered voice to move

    expect(bubbles('a')[0]!.querySelector('.bubble__speaker')).toBe(chip);
  });

  it('redraws the log when a merge forgets a voice without changing a name', async () => {
    seed();
    fetchMock.mockImplementation(() => Promise.resolve(ok('Eat up.')));
    mount();
    await startListening();
    emit({ type: 'voices', voices: [{ id: 'v3', name: 'Yebin' }] });
    emit(spoken('ears:v3'));
    await vi.waitFor(() => expect(bubbles('a')[0]!.dataset.status).toBe('done'));
    expect(chipLabels('a')).toEqual(['Yebin']);

    emit({ type: 'speakers', merge: { 'ears:v3': 'S1:7' } });

    expect(chipLabels('a')).toEqual(['Speaker 3']);
  });

  it('starts the remembered voices section hidden before Settings opens', () => {
    seed();
    mount();
    expect(document.querySelector<HTMLElement>('.settings__remembered')!.hidden).toBe(true);
  });
});

describe('Soniox', () => {
  const settingsDialog = () => document.querySelector<HTMLDialogElement>('.settings-dialog')!;
  const engineSelect = () => document.querySelector<HTMLSelectElement>('.settings-dialog [name="engine"]')!;
  const field = (name: string) => document.querySelector<HTMLInputElement>(`.settings-dialog [name="${name}"]`)!;
  const hiddenField = (name: string) => Boolean(field(name).closest('[hidden]'));
  const openSettings = () => root.querySelector<HTMLButtonElement>('.seam__settings')!.click();
  const choose = (value: string) => {
    engineSelect().value = value;
    engineSelect().dispatchEvent(new Event('change'));
  };
  const mountDefault = () => {
    const input: AudioInput = { sampleRate: 48000, onFrame: () => undefined, onInterrupt: (cb) => (interrupt = cb), stop: vi.fn() };
    mountApp(root, localStorage, { openInput: () => Promise.resolve(input) });
  };

  it('shows only the chosen engine fields, with a help line that names where audio goes', () => {
    seed({ engine: 'ears' });
    mount();
    openSettings();
    expect(hiddenField('earsUrl')).toBe(false);
    expect(hiddenField('sonioxKey')).toBe(true);

    choose('soniox');
    expect(hiddenField('earsUrl')).toBe(true);
    expect(hiddenField('sonioxKey')).toBe(false);
    expect(hiddenField('tableSize')).toBe(true);
    expect(document.querySelector('.settings__listening .settings__help')!.textContent).toContain('Soniox');

    choose('ears');
    expect(hiddenField('earsUrl')).toBe(false);
    expect(hiddenField('sonioxKey')).toBe(true);
    expect(hiddenField('tableSize')).toBe(false);
    expect(document.querySelector('.settings__listening .settings__help')!.textContent).toContain('nunchi-ears');
  });

  it('requires the Soniox key before saving Soniox and focuses the field', () => {
    seed({ engine: 'ears' });
    mount();
    openSettings();
    choose('soniox');
    field('sonioxKey').value = '';
    settingsDialog().querySelector('form')!.requestSubmit();

    expect(document.querySelector('.settings__error')!.textContent).toBe('Paste your Soniox API key.');
    expect(document.activeElement).toBe(field('sonioxKey'));
    expect(settingsDialog().open).toBe(true);

    field('sonioxKey').value = 'snx-test-key';
    settingsDialog().querySelector('form')!.requestSubmit();
    expect(settingsDialog().open).toBe(false);
    expect(JSON.parse(localStorage.getItem('nunchi.settings.v1')!).engine).toBe('soniox');
  });

  it('creates a Soniox engine with the saved key and shows Listening · Soniox', async () => {
    seed({ engine: 'soniox', sonioxKey: 'snx-test-key' });
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ api_key: 'snx_temp' }), { status: 200 }));
    vi.stubGlobal('WebSocket', FakeWs);
    mountDefault();
    listenButton().click();
    await flush();

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.soniox.com/v1/auth/temporary-api-key');
    expect(init.headers).toEqual(expect.objectContaining({ Authorization: 'Bearer snx-test-key' }));

    const socket = FakeWs.all.at(-1)!;
    expect(socket.protocols).toEqual(['soniox-api-key', 'snx_temp']);
    socket.open();
    socket.receive({ tokens: [] });
    expect(status('a')).toBe('Listening · Soniox');
  });

  it('shows only the Deepgram key for Deepgram, with its own help line', () => {
    seed({ engine: 'ears' });
    mount();
    openSettings();
    choose('deepgram');
    expect(hiddenField('deepgramKey')).toBe(false);
    expect(hiddenField('sonioxKey')).toBe(true);
    expect(hiddenField('earsUrl')).toBe(true);
    expect(hiddenField('tableSize')).toBe(true);
    expect(document.querySelector('.settings__listening .settings__help')!.textContent).toContain('Deepgram servers');

    choose('soniox');
    expect(hiddenField('deepgramKey')).toBe(true);
  });

  it('requires a Deepgram key of token characters before saving Deepgram and focuses the field', () => {
    seed({ engine: 'ears' });
    mount();
    openSettings();
    choose('deepgram');
    field('deepgramKey').value = '"0123abcd"';
    settingsDialog().querySelector('form')!.requestSubmit();

    expect(document.querySelector('.settings__error')!.textContent).toBe('Paste your Deepgram API key.');
    expect(document.activeElement).toBe(field('deepgramKey'));
    expect(settingsDialog().open).toBe(true);

    field('deepgramKey').value = '0123abcd';
    settingsDialog().querySelector('form')!.requestSubmit();
    expect(settingsDialog().open).toBe(false);
    const saved = JSON.parse(localStorage.getItem('nunchi.settings.v1')!);
    expect(saved.engine).toBe('deepgram');
    expect(saved.deepgramKey).toBe('0123abcd');
  });

  it('creates a Deepgram engine with the key as its token and shows Listening · Deepgram', async () => {
    seed({ engine: 'deepgram', deepgramKey: 'dg-test-key' });
    vi.stubGlobal('WebSocket', FakeWs);
    mountDefault();
    listenButton().click();
    await flush();

    const socket = FakeWs.all.at(-1)!;
    expect(socket.url.startsWith('wss://api.deepgram.com/v1/listen?')).toBe(true);
    expect(socket.protocols).toEqual(['token', 'dg-test-key']);
    socket.open();
    socket.receive({ type: 'Results', is_final: false, channel: { alternatives: [{ words: [] }] } });
    expect(status('a')).toBe('Listening · Deepgram');
  });

  it('says Deepgram rejected the key when its handshake fails and the check answers 401', async () => {
    seed({ engine: 'deepgram', deepgramKey: 'dg-wrong-key' });
    fetchMock.mockResolvedValue(new Response('', { status: 401 }));
    vi.stubGlobal('WebSocket', FakeWs);
    mountDefault();
    listenButton().click();
    await flush();

    FakeWs.all.at(-1)!.close();
    await vi.waitFor(() => expect(status('a')).toBe('Deepgram rejected the API key. Check Settings.'));
    expect(fetchMock.mock.calls.at(-1)![0]).toBe('https://api.deepgram.com/v1/listen?model=nova-3');
  });

  it('clears the remembered nunchi-ears voices when the engine changes', async () => {
    seed();
    fetchMock.mockImplementation(() => Promise.resolve(ok('Eat up.')));
    mount();
    await startListening();
    emit({ type: 'voices', voices: [{ id: 'v3', name: 'Yebin' }] });
    emit(segment({ speaker: 'ears:v3', final: true }));
    await vi.waitFor(() => expect(chipLabels('a')).toEqual(['Yebin']));

    openSettings();
    choose('soniox');
    field('sonioxKey').value = 'snx-test-key';
    settingsDialog().querySelector('form')!.requestSubmit();

    openSettings();
    expect(document.querySelector<HTMLElement>('.settings__remembered')!.hidden).toBe(true);
    expect(chipLabels('a')).toEqual(['Speaker 3']);
  });
});

describe('word list', () => {
  const settingsDialog = () => document.querySelector<HTMLDialogElement>('.settings-dialog')!;
  const termsField = () => settingsDialog().querySelector<HTMLTextAreaElement>('[name="terms"]')!;
  const openSettings = () => root.querySelector<HTMLButtonElement>('.seam__settings')!.click();
  const submit = () => settingsDialog().querySelector('form')!.requestSubmit();
  const input = (): AudioInput => ({
    sampleRate: 48000,
    onFrame: () => undefined,
    onInterrupt: (cb) => (interrupt = cb),
    stop: vi.fn(),
  });

  it('fills the word list field and saves it trimmed', () => {
    seed({ terms: 'Yebin = 예빈' });
    mount();
    openSettings();
    expect(termsField().value).toBe('Yebin = 예빈');

    termsField().value = '  Yebin = 예빈\n냄새 = smell  ';
    submit();

    expect(JSON.parse(localStorage.getItem('nunchi.settings.v1')!).terms).toBe('Yebin = 예빈\n냄새 = smell');
  });

  it('sends the word list pieces to the engine and restarts listening when they change', async () => {
    seed({ terms: 'Yebin = 예빈' });
    let options: ListenOptions | undefined;
    const stop = vi.fn();
    mountApp(root, localStorage, {
      openInput: () => Promise.resolve(input()),
      createEngine: () => ({
        start: (_i, o, e) => {
          options = o;
          emit = e;
        },
        stop,
      }),
    });
    listenButton().click();
    await flush();
    expect(options?.terms).toEqual(['Yebin', '예빈']);

    openSettings();
    termsField().value = 'Yebin = 예빈\n냄새 = smell';
    submit();
    expect(stop).toHaveBeenCalled();
  });
});
