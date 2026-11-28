// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountApp } from './app';
import { DEFAULT_SETTINGS } from './core/storage';
import type { Message, Settings } from './core/types';

const encoder = new TextEncoder();
const sse = (text: string) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`;
const ok = (text: string) =>
  new Response(
    new ReadableStream({
      start(c) {
        c.enqueue(encoder.encode(sse(text)));
        c.close();
      },
    }),
    { status: 200 },
  );
const fail = (status: number) => new Response('{}', { status });

// jsdom has no modal dialog support; real browsers do.
if (!HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
}

let root: HTMLElement;
let fetchMock: ReturnType<typeof vi.fn>;

function seed(settings: Partial<Settings> = {}, conversation: Message[] = []) {
  localStorage.setItem('nunchi.settings.v1', JSON.stringify({ ...DEFAULT_SETTINGS, apiKey: 'sk-test', ...settings }));
  localStorage.setItem('nunchi.conversation.v1', JSON.stringify(conversation));
}
const pane = (side: 'a' | 'b') => root.querySelector<HTMLElement>(`.pane[data-side="${side}"]`)!;
const bubbles = (side: 'a' | 'b') => [...pane(side).querySelectorAll<HTMLLIElement>('.bubble')];
const lastText = (side: 'a' | 'b') => bubbles(side).at(-1)?.textContent ?? '';
const button = (scope: HTMLElement, label: string) =>
  [...scope.querySelectorAll('button')].find((b) => b.textContent?.includes(label) && !b.closest('[hidden]'));

function send(side: 'a' | 'b', text: string) {
  const textarea = pane(side).querySelector('textarea')!;
  textarea.value = text;
  textarea.dispatchEvent(new Event('input'));
  pane(side).querySelector('form')!.requestSubmit();
}

beforeEach(() => {
  localStorage.clear();
  document.body.replaceChildren();
  root = document.createElement('main');
  document.body.append(root);
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('table mode', () => {
  it('starts with the owner writing at the bottom and the guest pane on top, in Korean', () => {
    seed();
    mountApp(root);
    expect(pane('a').dataset.position).toBe('bottom');
    expect(pane('b').dataset.position).toBe('top');
    expect(pane('b').lang).toBe('ko');
    expect(button(pane('b'), '답장하기')).toBeTruthy();
    expect(pane('b').querySelector('form')!.hidden).toBe(true);
  });

  it('streams the owner message into the guest pane as Korean, with the original below', async () => {
    seed();
    fetchMock.mockResolvedValueOnce(ok('안녕하세요, 어머님'));
    mountApp(root);

    send('a', 'Hello, nice to meet you');

    expect(lastText('a')).toContain('Hello, nice to meet you');
    await vi.waitFor(() => expect(lastText('b')).toContain('안녕하세요, 어머님'));
    expect(bubbles('b').at(-1)!.querySelector('.bubble__original')!.textContent).toBe('Hello, nice to meet you');
  });

  it('lets the guest take the bottom by tapping reply, then translates their Korean into English', async () => {
    seed();
    fetchMock.mockResolvedValueOnce(ok('Yes, I am fine.'));
    mountApp(root);

    button(pane('b'), '답장하기')!.click();
    expect(pane('b').dataset.position).toBe('bottom');
    expect(pane('a').dataset.position).toBe('top');
    expect(pane('b').querySelector('form')!.hidden).toBe(false);

    send('b', '네, 잘 지내요');
    await vi.waitFor(() => expect(lastText('a')).toContain('Yes, I am fine.'));
  });

  it('gives the second message the first one as context (one request at a time)', async () => {
    seed();
    fetchMock.mockResolvedValueOnce(ok('제 남동생이 와요.')).mockResolvedValueOnce(ok('늦을 거예요.'));
    mountApp(root);

    send('a', 'My brother is coming.');
    send('a', "He'll be late.");

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const second = JSON.parse(String(fetchMock.mock.calls[1]![1].body)).messages;
    expect(second).toContainEqual({ role: 'assistant', content: '제 남동생이 와요.' });
    expect(second.at(-1).content).toContain("He'll be late.");
  });
});

describe('errors', () => {
  it('shows the cause and a settings button to the owner, and only a neutral wait message to the guest', async () => {
    seed();
    fetchMock.mockResolvedValueOnce(fail(401));
    mountApp(root);

    send('a', 'Hello');

    await vi.waitFor(() => expect(lastText('a')).toContain('API key rejected'));
    expect(button(bubbles('a').at(-1)!, 'Settings')).toBeTruthy();
    expect(lastText('b')).toContain('잠시만 기다려 주세요');
    expect(lastText('b')).not.toContain('API');
    expect(bubbles('b').at(-1)!.querySelector('button')).toBeNull();
  });

  it('lets either side retry a temporary failure, keeping the message in place', async () => {
    seed();
    fetchMock.mockResolvedValueOnce(fail(503)).mockResolvedValueOnce(ok('잘 먹겠습니다'));
    mountApp(root);

    send('a', 'Thanks for the food');
    await vi.waitFor(() => expect(button(bubbles('b').at(-1)!, '다시 시도')).toBeTruthy());

    button(bubbles('b').at(-1)!, '다시 시도')!.click();

    await vi.waitFor(() => expect(lastText('b')).toContain('잘 먹겠습니다'));
    expect(bubbles('b')).toHaveLength(1);
  });

  it('opens settings instead of calling the API when there is no key', async () => {
    seed({ apiKey: '' });
    mountApp(root);
    const dialog = document.querySelector('dialog')!;
    dialog.close();

    send('a', 'Hello');

    await vi.waitFor(() => expect(dialog.open).toBe(true));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('brings back a message that was pending at reload as an interrupted error with retry', () => {
    seed({}, [{ id: 'x', from: 'a', text: 'Hello', translation: '', status: 'pending' }]);
    mountApp(root);
    expect(lastText('a')).toContain('interrupted');
    expect(button(bubbles('a').at(-1)!, 'Retry')).toBeTruthy();
  });
});

describe('composer', () => {
  it('does not send on Enter while a Korean IME composition is open', () => {
    seed();
    mountApp(root);
    button(pane('b'), '답장하기')!.click();
    const textarea = pane('b').querySelector('textarea')!;
    textarea.value = '안녕하세';
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }));
    expect(bubbles('b')).toHaveLength(0);
  });

  it('sends on Enter once composition has ended, and keeps Shift+Enter for new lines', async () => {
    seed();
    fetchMock.mockResolvedValue(ok('Hello'));
    mountApp(root);
    const textarea = pane('a').querySelector('textarea')!;
    textarea.value = 'Hi';
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }));
    expect(bubbles('a')).toHaveLength(0);
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(bubbles('a')).toHaveLength(1);
    expect(textarea.value).toBe('');
  });

  it('waits for compositionend before sending when the send button is tapped mid-syllable', () => {
    seed();
    fetchMock.mockResolvedValue(ok('Hello'));
    mountApp(root);
    button(pane('b'), '답장하기')!.click();
    const textarea = pane('b').querySelector('textarea')!;
    textarea.dispatchEvent(new CompositionEvent('compositionstart'));
    textarea.value = '안녕하세';
    pane('b').querySelector('form')!.requestSubmit();
    expect(bubbles('b')).toHaveLength(0);

    textarea.value = '안녕하세요';
    textarea.dispatchEvent(new CompositionEvent('compositionend'));
    expect(lastText('b')).toContain('안녕하세요');
  });

  it('asks a Korean guest to switch keyboards when they type Latin letters', () => {
    seed();
    mountApp(root);
    button(pane('b'), '답장하기')!.click();
    const textarea = pane('b').querySelector('textarea')!;
    const hint = pane('b').querySelector<HTMLElement>('.composer__hint')!;
    textarea.value = 'dkssud';
    textarea.dispatchEvent(new Event('input'));
    expect(hint.hidden).toBe(false);
    textarea.value = '안녕';
    textarea.dispatchEvent(new Event('input'));
    expect(hint.hidden).toBe(true);
  });
});

describe('settings', () => {
  const dialog = () => document.querySelector('dialog')!;
  const field = <T extends HTMLElement>(name: string) => dialog().querySelector<T>(`[name="${name}"]`)!;
  const openSettings = () => (root.querySelector<HTMLButtonElement>('.seam__settings')!.click(), dialog());

  it('opens on first run when there is no API key', () => {
    seed({ apiKey: '' });
    mountApp(root);
    expect(dialog().open).toBe(true);
  });

  it('switches the owner language and starts a new conversation after confirming', () => {
    seed({}, [{ id: '1', from: 'a', text: 'Hi', translation: '안녕', status: 'done' }]);
    mountApp(root);
    openSettings();
    field<HTMLSelectElement>('langA').value = 'tr';
    dialog().querySelector('form')!.requestSubmit();

    expect(window.confirm).toHaveBeenCalled();
    expect(bubbles('a')).toHaveLength(0);
    expect(pane('a').lang).toBe('tr');
    expect(pane('a').querySelector('textarea')!.placeholder).toBe('Mesajınızı yazın');
    expect(dialog().open).toBe(false);
  });

  it('shows a validation error and stays open for a non-https base URL', () => {
    seed();
    mountApp(root);
    openSettings();
    field<HTMLInputElement>('baseUrl').value = 'http://example.com';
    dialog().querySelector('form')!.requestSubmit();

    expect(dialog().open).toBe(true);
    expect(dialog().querySelector('[role="alert"]')!.textContent).toContain('https://');
  });

  it('clears the conversation from settings after confirming', () => {
    seed({}, [{ id: '1', from: 'a', text: 'Hi', translation: '안녕', status: 'done' }]);
    mountApp(root);
    openSettings();
    button(dialog(), 'Clear conversation')!.click();
    expect(bubbles('a')).toHaveLength(0);
    expect(JSON.parse(localStorage.getItem('nunchi.conversation.v1')!)).toEqual([]);
  });

  it('applies the rotate and text-size settings to the table', () => {
    seed();
    mountApp(root);
    openSettings();
    field<HTMLInputElement>('flipTop').checked = false;
    field<HTMLSelectElement>('textScale').value = '1.5';
    dialog().querySelector('form')!.requestSubmit();
    expect(root.dataset.flip).toBe('false');
    expect(root.dataset.scale).toBe('1.5');
  });
});
