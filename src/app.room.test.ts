// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mountApp } from './app';
import { language } from './core/languages';
import { DEFAULT_SETTINGS, loadRoom } from './core/storage';
import type { Message, Settings } from './core/types';
import type { AudioInput, EngineEvent, ListenEngine, Segment } from './listen/types';
import { FakeRelay } from './room/fake-relay';
import { RoomGuest } from './room/guest';
import { parseRoomLink } from './room/link';
import type { HostMessage } from './room/wire';

if (!HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
}

const EARS = { engine: 'ears' as const, earsUrl: 'wss://mac.example', earsToken: 'tok' };
const en = language('en').ui;
let relay: FakeRelay;
let root: HTMLElement;
let emit: (e: EngineEvent) => void;
let respond: () => Promise<Response>;
let shared: string[];

const until = (check: () => void) => vi.waitFor(check, { timeout: 3_000, interval: 5 });
const button = () => root.querySelector<HTMLButtonElement>('.seam__room')!;
const dialog = () => document.querySelector<HTMLDialogElement>('.room')!;
const settings = () => document.querySelector<HTMLDialogElement>('.settings-dialog:not(.room, .speaker-dialog)')!;
const part = (name: string) => dialog().querySelector<HTMLElement>(name)!;
const retry = () => [...dialog().querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === en.retry)!;
const old: Message = { id: 'old', from: 'a', text: 'from last week', translation: '지난주', status: 'done' };
const ok = (text: string) => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`, { status: 200 });

function mount(settings: Partial<Settings> = EARS, messages: Message[] = []) {
  localStorage.setItem('nunchi.settings.v1', JSON.stringify({ ...DEFAULT_SETTINGS, apiKey: 'sk', ...settings }));
  localStorage.setItem('nunchi.conversation.v1', JSON.stringify(messages));
  const input: AudioInput = { sampleRate: 48000, onFrame: () => undefined, onInterrupt: () => undefined, stop: vi.fn() };
  const engine: ListenEngine = { start: (_i, _o, e) => (emit = e), stop: vi.fn() };
  mountApp(root, localStorage, { openInput: () => Promise.resolve(input), createEngine: () => engine, RoomSocket: relay.Socket });
}

/** The link as a share target gets it; the code on the screen holds the same one. */
async function link(): Promise<string> {
  shared = [];
  [...dialog().querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === en.room.share)!.click();
  await until(() => expect(shared.length).toBe(1));
  return shared[0]!;
}
async function openRoom(): Promise<void> {
  button().click();
  await until(() => expect(part('.room__code').querySelector('svg')).not.toBeNull());
}
async function guest() {
  const heard: HostMessage[] = [];
  const room = new RoomGuest(parseRoomLink(new URL(await link()).hash)!, { onStatus: () => undefined, onMessage: (m) => heard.push(m) }, relay.Socket);
  void room.start();
  await until(() => expect(heard.length).toBeGreaterThan(0));
  const texts = () => heard.flatMap((m) => (m.type === 'messages' ? m.messages : m.type === 'message' ? [m.message] : [])).map((m) => m.text);
  return { heard, room, texts };
}
function write(text: string) {
  const composer = root.querySelector<HTMLFormElement>('.pane[data-side="a"] .composer')!;
  composer.querySelector('textarea')!.value = text;
  composer.requestSubmit();
}
const segment = (id: number, text: string): Segment => ({ key: `S1:${id}`, speaker: 'S1:2', role: 'other', language: 'ko', text, final: true });

beforeEach(() => {
  localStorage.clear();
  relay = new FakeRelay();
  respond = () => Promise.resolve(ok('번역'));
  vi.stubGlobal('fetch', vi.fn(() => respond()));
  Object.defineProperty(navigator, 'share', { configurable: true, value: ({ url }: { url: string }) => (shared.push(url), Promise.resolve()) });
  document.body.replaceChildren((root = document.createElement('main')));
});

describe('the second-phone button', () => {
  it('is there only when nunchi-ears is paired, and opens no connection by itself', () => {
    mount({});
    expect(button().hidden).toBe(true);
    document.body.replaceChildren((root = document.createElement('main')));
    mount();
    expect(button().hidden).toBe(false);
    expect(button().getAttribute('aria-label')).toBe(en.room.title);
    expect(relay.phones.length).toBe(0);
  });

  it('shows the code once the relay is ready, and counts phones on the seam and in the sheet', async () => {
    mount();
    button().click();
    expect(dialog().open).toBe(true);
    expect(part('.room__state').textContent).toBe(en.connecting);
    expect(part('.room__code').hidden).toBe(true);
    await until(() => expect(part('.room__code').hidden).toBe(false));
    expect(part('.room__state').hidden).toBe(true);
    await guest();
    expect(part('.room__phones').textContent).toBe('Connected phones: 1');
    expect(root.querySelector('.seam__count')!.textContent).toBe('1');
    expect(button().getAttribute('aria-label')).toBe(`${en.room.title} · 1`);
    expect(root.querySelector('.pane[data-side="a"] .toast')!.textContent).toBe(en.room.joined);
  });

  it('copies the link where there is no share sheet', async () => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (url: string) => (shared.push(url), Promise.resolve()) } });
    mount();
    await openRoom();
    const url = await link();
    expect(url).toMatch(/#join=mac\.example&key=.{43}&lang=ko$/);
    await until(() => expect(part('.room__state').textContent).toBe(en.room.copied));
  });

  it('says why it stopped and tries again', async () => {
    mount({ ...EARS, earsToken: 'wrong' });
    button().click();
    await until(() => expect(part('.room__state').textContent).toBe(en.listenStopped.auth));
    expect(part('.room__code').hidden).toBe(true);
    const before = relay.phones.length;
    retry().click();
    await until(() => expect(relay.phones.length).toBe(before + 1));
  });
});

describe('what a guest phone gets from the app', () => {
  it('sees typed and spoken lines from now on, never the old conversation', async () => {
    mount(EARS, [old]);
    await openRoom();
    const { heard, texts } = await guest();
    write('Dinner was lovely');
    await until(() => expect(heard.some((m) => m.type === 'message' && m.message.translation === '번역')).toBe(true));
    expect(texts()).not.toContain(old.text);
    root.querySelector<HTMLButtonElement>('.seam__listen')!.click();
    await until(() => expect(emit).toBeTypeOf('function'));
    emit({ type: 'state', state: 'listening' });
    emit({ type: 'segment', segment: { ...segment(1, '이 김치는'), final: false } });
    await until(() => expect(heard.some((m) => m.type === 'live' && m.entries[0]?.text === '이 김치는')).toBe(true));
    expect(heard.some((m) => m.type === 'listen' && m.text === language('ko').ui.listening)).toBe(true);
  });

  it('never joins a new sentence to one from before the room opened', async () => {
    mount();
    respond = () => new Promise(() => undefined); // the translator is busy, so sentences wait
    root.querySelector<HTMLButtonElement>('.seam__listen')!.click();
    await until(() => expect(emit).toBeTypeOf('function'));
    emit({ type: 'state', state: 'listening' });
    write('first');
    emit({ type: 'segment', segment: segment(1, '전에 한 말') });
    await openRoom();
    const { texts } = await guest();
    emit({ type: 'segment', segment: segment(2, '방에서 한 말') });
    await until(() => expect(texts()).toContain('방에서 한 말'));
    expect(texts().join()).not.toContain('전에 한 말');
  });

  it('may retry a network failure but not a key problem', async () => {
    mount();
    await openRoom();
    const { heard, room } = await guest();
    const failed = () => heard.flatMap((m) => (m.type === 'message' && m.message.status === 'error' ? [m.message] : []));
    respond = () => Promise.resolve(new Response('{}', { status: 401 }));
    write('one');
    await until(() => expect(failed().length).toBe(1));
    respond = () => Promise.resolve(ok('고쳤어요'));
    room.retry(failed()[0]!.id);
    await new Promise((r) => setTimeout(r, 100));
    expect(heard.some((m) => m.type === 'message' && m.message.translation === '고쳤어요')).toBe(false);
    respond = () => Promise.reject(new TypeError('offline'));
    write('two');
    await until(() => expect(failed().some((m) => m.text === 'two')).toBe(true));
    respond = () => Promise.resolve(ok('고쳤어요'));
    room.retry(failed().find((m) => m.text === 'two')!.id);
    await until(() => expect(heard.some((m) => m.type === 'message' && m.message.translation === '고쳤어요')).toBe(true));
  });

  it('is asked before everyone is sent away, and the key is gone afterwards', async () => {
    mount();
    await openRoom();
    await guest();
    const end = [...dialog().querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === en.room.end)!;
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    end.click();
    expect(loadRoom()).not.toBeNull();
    confirm.mockReturnValue(true);
    end.click();
    expect(confirm).toHaveBeenCalledWith(en.room.endConfirm);
    expect([loadRoom(), dialog().open, root.querySelector<HTMLElement>('.seam__count')!.hidden]).toEqual([null, false, true]);
  });

  it('goes on after the conversation was cleared', async () => {
    mount(EARS, [old]);
    await openRoom();
    const { texts } = await guest();
    vi.stubGlobal('confirm', () => true);
    root.querySelector<HTMLButtonElement>('.seam__settings')!.click();
    settings().querySelector<HTMLButtonElement>('.settings__clear')!.click();
    write('a new start');
    await until(() => expect(texts()).toContain('a new start'));
  });

  it('moves with a new address or token of nunchi-ears', async () => {
    mount();
    await openRoom();
    root.querySelector<HTMLButtonElement>('.seam__settings')!.click();
    settings().querySelector<HTMLInputElement>('input[name="earsToken"]')!.value = 'another';
    settings().querySelector('form')!.requestSubmit();
    await until(() => expect(part('.room__state').textContent).toBe(en.listenStopped.auth)); // the fake relay knows only one token
  });

  it('continues after a reload of the owner’s page', async () => {
    mount();
    await openRoom();
    const { heard } = await guest();
    const views = heard.filter((m) => m.type === 'view').length;
    document.body.replaceChildren((root = document.createElement('main')));
    mount();
    await until(() => expect(heard.filter((m) => m.type === 'view').length).toBeGreaterThan(views));
    expect(root.querySelector('.seam__count')!.textContent).toBe('1');
  });
});
