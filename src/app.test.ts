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

const hang = () =>
  fetchMock.mockImplementation(
    (_url: string, init: RequestInit) =>
      new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason))),
  );
const failWith = (status: number, message: string) =>
  new Response(JSON.stringify({ error: { message } }), { status });

/** A response whose stream the test feeds by hand. */
function controlledStream() {
  let feed!: ReadableStreamDefaultController<Uint8Array>;
  const response = new Response(new ReadableStream<Uint8Array>({ start: (c) => (feed = c) }), { status: 200 });
  const push = (text: string) =>
    feed.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`));
  const end = () => {
    feed.enqueue(encoder.encode('data: [DONE]\n\n'));
    feed.close();
  };
  return { response, push, end };
}

function remount() {
  document.body.replaceChildren();
  root = document.createElement('main');
  document.body.append(root);
  mountApp(root);
}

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

  it('moves focus into the new writer pane when the halves swap', () => {
    seed();
    mountApp(root);
    const reply = button(pane('b'), '답장하기')!;
    reply.focus();
    reply.click();
    expect(document.activeElement).toBe(pane('b'));
  });

  it('announces a translation once, when it settles, instead of every streamed piece', async () => {
    seed();
    fetchMock.mockResolvedValueOnce(ok('안녕하세요'));
    mountApp(root);
    expect(pane('b').querySelector('[aria-live]:not([role="status"])')).toBeNull();
    send('a', 'Hello');
    await vi.waitFor(() => expect(pane('b').querySelector('.sr-only')!.textContent).toBe('안녕하세요'));
    expect(pane('a').querySelector('.sr-only')!.textContent).toBe('');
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

  it('shows the translation while it streams, and announces it only once it is complete', async () => {
    seed();
    const stream = controlledStream();
    fetchMock.mockResolvedValueOnce(stream.response);
    mountApp(root);
    send('a', 'Hello, nice to meet you');

    stream.push('안녕하세요, 어머님');
    await vi.waitFor(() => expect(lastText('b')).toBe('안녕하세요, 어머님'));
    const status = pane('b').querySelector('.sr-only')!;
    expect(status.textContent).toBe('');

    stream.push('. 반가워요.');
    stream.end();
    await vi.waitFor(() => expect(status.textContent).toBe('안녕하세요, 어머님. 반가워요.'));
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

  it.each([
    [402, 'Insufficient Balance', 'Your API balance is empty.'],
    [400, 'Model Not Exist', 'Check the model and base URL in Settings.'],
  ])('routes HTTP %i to the owner with detail and settings; the guest only waits', async (status, message, cause) => {
    seed();
    fetchMock.mockResolvedValueOnce(failWith(status, message));
    mountApp(root);
    send('a', 'Hello');

    await vi.waitFor(() => expect(lastText('a')).toContain(cause));
    const owner = bubbles('a').at(-1)!;
    expect(owner.querySelector('.bubble__detail')!.textContent).toBe(`HTTP ${status}: ${message}`);
    expect(button(owner, 'Settings')).toBeTruthy();
    const guest = bubbles('b').at(-1)!;
    expect(guest.textContent).toBe('번역하지 못했어요 · 잠시만 기다려 주세요');
    expect(guest.querySelector('button, .bubble__detail')).toBeNull();
  });

  it('shows a failed guest message as not delivered on their side, with the cause on the owner side', async () => {
    seed();
    fetchMock.mockResolvedValueOnce(fail(503));
    mountApp(root);
    button(pane('b'), '답장하기')!.click();
    send('b', '네');

    await vi.waitFor(() => expect(lastText('a')).toContain('The translation service had a problem.'));
    expect(button(bubbles('a').at(-1)!, 'Retry')).toBeTruthy();
    expect(button(bubbles('a').at(-1)!, 'Settings')).toBeFalsy();
    expect(lastText('b')).toContain('전송되지 않았어요');
    expect(button(bubbles('b').at(-1)!, '다시 시도')).toBeTruthy();
  });

  it('treats a reply that is only an echoed tag as an empty translation, not a blank bubble', async () => {
    seed();
    fetchMock.mockResolvedValueOnce(ok('[A→Korean]'));
    mountApp(root);
    send('a', 'Hello');
    await vi.waitFor(() => expect(lastText('a')).toContain('The translation came back empty.'));
    expect(button(bubbles('b').at(-1)!, '다시 시도')).toBeTruthy();
  });

  it('retries a failed message in its own place while later messages stay put', async () => {
    seed();
    fetchMock
      .mockResolvedValueOnce(fail(503))
      .mockResolvedValueOnce(ok('둘'))
      .mockResolvedValueOnce(ok('하나'));
    mountApp(root);
    send('a', 'one');
    send('a', 'two');
    await vi.waitFor(() => expect(lastText('b')).toContain('둘'));
    const firstId = bubbles('b')[0]!.dataset.id;

    button(bubbles('b')[0]!, '다시 시도')!.click();

    await vi.waitFor(() => expect(bubbles('b')[0]!.textContent).toContain('하나'));
    expect(bubbles('b')[0]!.dataset.id).toBe(firstId);
    expect(bubbles('b')[1]!.textContent).toContain('둘');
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

  it('saves a message as soon as it is sent, so a tab closed mid-translation can retry it', () => {
    seed();
    hang();
    mountApp(root);
    send('a', 'Hello');

    const stored = JSON.parse(localStorage.getItem('nunchi.conversation.v1')!);
    expect(stored).toMatchObject([{ text: 'Hello', status: 'pending' }]);
    remount();
    expect(lastText('a')).toContain('interrupted');
  });

  it('saves the translation when it settles', async () => {
    seed();
    fetchMock.mockResolvedValueOnce(ok('안녕하세요'));
    mountApp(root);
    send('a', 'Hello');
    await vi.waitFor(() => expect(lastText('b')).toContain('안녕하세요'));
    const stored = JSON.parse(localStorage.getItem('nunchi.conversation.v1')!);
    expect(stored).toMatchObject([{ status: 'done', translation: '안녕하세요' }]);
  });

  it('shows "translating…" in the reader\'s language while waiting', () => {
    seed();
    hang();
    mountApp(root);
    send('a', 'Hi');
    expect(lastText('b')).toBe('번역 중이에요…');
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

  it('does not send on Enter with keyCode 229 (Safari and Android IMEs mid-syllable)', () => {
    seed();
    mountApp(root);
    const textarea = pane('a').querySelector('textarea')!;
    textarea.value = '안녕하세';
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });
    Object.defineProperty(enter, 'keyCode', { value: 229 });
    textarea.dispatchEvent(enter);
    expect(bubbles('a')).toHaveLength(0);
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

  it('does not send when a composition simply ends, and sends at once after one has ended', () => {
    seed();
    fetchMock.mockResolvedValue(ok('Hi'));
    mountApp(root);
    button(pane('b'), '답장하기')!.click();
    const textarea = pane('b').querySelector('textarea')!;
    textarea.dispatchEvent(new CompositionEvent('compositionstart'));
    textarea.value = '안';
    textarea.dispatchEvent(new CompositionEvent('compositionend'));
    expect(bubbles('b')).toHaveLength(0);

    pane('b').querySelector('form')!.requestSubmit();
    expect(bubbles('b')).toHaveLength(1);
  });

  it('sends a deferred message once, not again on the next composition', () => {
    seed();
    fetchMock.mockResolvedValue(ok('Hi'));
    mountApp(root);
    button(pane('b'), '답장하기')!.click();
    const textarea = pane('b').querySelector('textarea')!;
    textarea.dispatchEvent(new CompositionEvent('compositionstart'));
    textarea.value = '안녕';
    pane('b').querySelector('form')!.requestSubmit();
    textarea.dispatchEvent(new CompositionEvent('compositionend'));
    expect(bubbles('b')).toHaveLength(1);

    textarea.dispatchEvent(new CompositionEvent('compositionstart'));
    textarea.value = '네';
    textarea.dispatchEvent(new CompositionEvent('compositionend'));
    expect(bubbles('b')).toHaveLength(1);
  });

  it('grows the message box from JS where CSS field-sizing is missing', () => {
    seed();
    mountApp(root);
    const textarea = pane('a').querySelector('textarea')!;
    textarea.value = 'line one\nline two';
    textarea.dispatchEvent(new Event('input'));
    expect(textarea.style.height).toMatch(/px$/);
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

  it('keeps the languages and the conversation when the owner cancels the language change', () => {
    seed({}, [{ id: '1', from: 'a', text: 'Hi', translation: '안녕', status: 'done' }]);
    vi.mocked(window.confirm).mockReturnValue(false);
    mountApp(root);
    openSettings();
    field<HTMLSelectElement>('langA').value = 'tr';
    dialog().querySelector('form')!.requestSubmit();

    expect(pane('a').lang).toBe('en');
    expect(bubbles('a')).toHaveLength(1);
    expect(dialog().open).toBe(true);
  });

  it('keeps the conversation when the owner cancels Clear', () => {
    seed({}, [{ id: '1', from: 'a', text: 'Hi', translation: '안녕', status: 'done' }]);
    vi.mocked(window.confirm).mockReturnValue(false);
    mountApp(root);
    openSettings();
    button(dialog(), 'Clear conversation')!.click();
    expect(bubbles('a')).toHaveLength(1);
  });

  it('aborts the translation in flight when the conversation is cleared, and starts the next one fresh', async () => {
    seed();
    hang();
    mountApp(root);
    send('a', 'Hello');
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    openSettings();
    button(dialog(), 'Clear conversation')!.click();

    expect((fetchMock.mock.calls[0]![1] as RequestInit).signal!.aborted).toBe(true);
    expect(bubbles('a')).toHaveLength(0);
    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(ok('새로'));
    send('a', 'Again');
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const body = JSON.parse(String(fetchMock.mock.calls[0]![1].body));
    expect(body.messages.map((m: { role: string }) => m.role)).toEqual(['system', 'user']);
    await vi.waitFor(() => expect(lastText('b')).toContain('새로'));
  });

  it('remembers the base URL and rotation across reloads', async () => {
    seed();
    mountApp(root);
    openSettings();
    const baseUrl = field<HTMLInputElement>('baseUrl');
    baseUrl.value = 'https://api.openai.com/v1';
    baseUrl.dispatchEvent(new Event('input'));
    field<HTMLInputElement>('apiKey').value = 'sk-openai';
    field<HTMLInputElement>('flipTop').checked = false;
    dialog().querySelector('form')!.requestSubmit();

    remount();
    expect(root.dataset.flip).toBe('false');
    fetchMock.mockResolvedValueOnce(ok('Hi'));
    send('a', 'Merhaba');
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0]![0]).toBe('https://api.openai.com/v1/chat/completions');
  });

  it('shows a validation error, opening Advanced, and stays open for a non-https base URL', () => {
    seed();
    mountApp(root);
    openSettings();
    field<HTMLInputElement>('baseUrl').value = 'http://example.com';
    dialog().querySelector('form')!.requestSubmit();

    expect(dialog().open).toBe(true);
    expect(dialog().querySelector('[role="alert"]')!.textContent).toContain('https://');
    expect(dialog().querySelector('details')!.open).toBe(true);
  });

  it('shows the welcome notice only on first run, and labels text sizes in percent', () => {
    seed({ apiKey: '' });
    mountApp(root);
    expect(dialog().querySelector<HTMLElement>('.settings__notice')!.hidden).toBe(false);
    dialog().close();
    openSettings();
    expect(dialog().querySelector<HTMLElement>('.settings__notice')!.hidden).toBe(true);
    expect([...field<HTMLSelectElement>('textScale').options].map((o) => o.text)).toEqual(['100%', '125%', '150%']);
  });

  it('keeps the conversation without asking when only the scene changes', () => {
    seed({}, [{ id: '1', from: 'a', text: 'Hi', translation: '안녕', status: 'done' }]);
    mountApp(root);
    openSettings();
    field<HTMLTextAreaElement>('scene').value = 'Dinner at home';
    dialog().querySelector('form')!.requestSubmit();
    expect(window.confirm).not.toHaveBeenCalled();
    expect(bubbles('a')).toHaveLength(1);
  });

  it('does not ask before changing languages when there is no conversation yet', () => {
    seed();
    mountApp(root);
    openSettings();
    field<HTMLSelectElement>('langA').value = 'tr';
    dialog().querySelector('form')!.requestSubmit();
    expect(window.confirm).not.toHaveBeenCalled();
    expect(pane('a').lang).toBe('tr');
  });

  it('uses a custom model, and falls back to the default model when the field is cleared', async () => {
    seed();
    fetchMock.mockImplementation(() => Promise.resolve(ok('Hi'))); // a fresh body per request
    mountApp(root);
    openSettings();
    field<HTMLInputElement>('model').value = 'deepseek-v4-chat';
    dialog().querySelector('form')!.requestSubmit();
    send('a', 'one');
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1].body)).model).toBe('deepseek-v4-chat');

    openSettings();
    field<HTMLInputElement>('model').value = '  ';
    dialog().querySelector('form')!.requestSubmit();
    send('a', 'two');
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(JSON.parse(String(fetchMock.mock.calls[1]![1].body)).model).toBe('deepseek-chat');
  });

  it('keeps the key when only the path of the same host changes', () => {
    seed();
    mountApp(root);
    openSettings();
    const baseUrl = field<HTMLInputElement>('baseUrl');
    baseUrl.value = 'https://api.deepseek.com/v1';
    baseUrl.dispatchEvent(new Event('input'));
    expect(field<HTMLInputElement>('apiKey').value).toBe('sk-test');
    expect(dialog().querySelector('[role="alert"]')!.textContent).toBe('');
  });

  it('keeps a key the owner already typed when they then change the host', () => {
    seed();
    mountApp(root);
    openSettings();
    const apiKey = field<HTMLInputElement>('apiKey');
    apiKey.value = 'sk-new';
    apiKey.dispatchEvent(new Event('input'));
    const baseUrl = field<HTMLInputElement>('baseUrl');
    baseUrl.value = 'https://api.openai.com/v1';
    baseUrl.dispatchEvent(new Event('input'));
    expect(apiKey.value).toBe('sk-new');
  });

  it('has nothing to clear on a host change when no key was saved', () => {
    seed({ apiKey: '' });
    mountApp(root);
    const baseUrl = field<HTMLInputElement>('baseUrl');
    baseUrl.value = 'https://api.openai.com/v1';
    baseUrl.dispatchEvent(new Event('input'));
    expect(dialog().querySelector('[role="alert"]')!.textContent).toBe('');
  });

  it('still refuses the old key on a new host when the URL changed without an input event', () => {
    seed();
    mountApp(root);
    openSettings();
    const apiKey = field<HTMLInputElement>('apiKey');
    apiKey.value = 'sk-test';
    apiKey.dispatchEvent(new Event('input')); // typed in an earlier visit…
    button(dialog(), 'Cancel')!.click();

    openSettings(); // …does not count for this one
    field<HTMLInputElement>('baseUrl').value = 'https://api.openai.com/v1'; // e.g. autofill
    dialog().querySelector('form')!.requestSubmit();

    expect(dialog().open).toBe(true);
    expect(dialog().querySelector('[role="alert"]')!.textContent).toContain('new provider');
    expect(apiKey.value).toBe('');
  });

  it('clears the conversation from settings after confirming', () => {
    seed({}, [{ id: '1', from: 'a', text: 'Hi', translation: '안녕', status: 'done' }]);
    mountApp(root);
    openSettings();
    button(dialog(), 'Clear conversation')!.click();
    expect(bubbles('a')).toHaveLength(0);
    expect(JSON.parse(localStorage.getItem('nunchi.conversation.v1')!)).toEqual([]);
  });

  it('clears the saved key when the API host changes, so the old key never goes to the new host', () => {
    seed();
    mountApp(root);
    openSettings();
    const baseUrl = field<HTMLInputElement>('baseUrl');
    baseUrl.value = 'https://api.openai.com/v1';
    baseUrl.dispatchEvent(new Event('input'));
    expect(field<HTMLInputElement>('apiKey').value).toBe('');
    expect(dialog().querySelector('[role="alert"]')!.textContent).toBe('Enter the API key for the new provider.');

    const apiKey = field<HTMLInputElement>('apiKey');
    apiKey.value = 'sk-openai';
    apiKey.dispatchEvent(new Event('input'));
    dialog().querySelector('form')!.requestSubmit();

    expect(dialog().open).toBe(false);
    const saved = JSON.parse(localStorage.getItem('nunchi.settings.v1')!);
    expect([saved.baseUrl, saved.apiKey]).toEqual(['https://api.openai.com/v1', 'sk-openai']);
  });

  it('accepts the same key on the new host once it was typed again', () => {
    seed();
    mountApp(root);
    openSettings();
    const baseUrl = field<HTMLInputElement>('baseUrl');
    baseUrl.value = 'https://api.openai.com/v1';
    baseUrl.dispatchEvent(new Event('input'));
    const apiKey = field<HTMLInputElement>('apiKey');
    apiKey.value = 'sk-test';
    apiKey.dispatchEvent(new Event('input'));
    dialog().querySelector('form')!.requestSubmit();
    expect(dialog().open).toBe(false);
  });

  it('clears the key field when it rejects the key', () => {
    seed();
    mountApp(root);
    openSettings();
    const apiKey = field<HTMLInputElement>('apiKey');
    apiKey.value = 'sk-한글';
    apiKey.dispatchEvent(new Event('input'));
    dialog().querySelector('form')!.requestSubmit();
    expect(dialog().open).toBe(true);
    expect(apiKey.value).toBe('');
  });

  it('focuses the key field only when there is no key yet, so the keyboard does not cover the dialog', () => {
    seed({ apiKey: '' });
    mountApp(root);
    expect(field('apiKey').hasAttribute('autofocus')).toBe(true);
    dialog().close();
    localStorage.clear();
    seed();
    document.body.replaceChildren(root);
    mountApp(root);
    openSettings();
    expect(field('apiKey').hasAttribute('autofocus')).toBe(false);
    expect(dialog().querySelector('h2')!.hasAttribute('autofocus')).toBe(true);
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
