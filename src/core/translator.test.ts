import { afterEach, describe, expect, it, vi } from 'vitest';
import { TranslateError, translateStream } from './translator';

const encoder = new TextEncoder();
const delta = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
const DONE = 'data: [DONE]\n\n';

/** A Response whose body stream, like a real fetch, errors when the request signal aborts. */
function streamFetch(build: (enqueue: (s: string | Uint8Array) => void, close: () => void) => void, status = 200) {
  return vi.fn((_url: string, init: RequestInit) => {
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        init.signal?.addEventListener('abort', () => c.error(init.signal?.reason));
        build((s) => c.enqueue(typeof s === 'string' ? encoder.encode(s) : s), () => c.close());
      },
    });
    return Promise.resolve(new Response(body, { status }));
  });
}
const replying = (raw: string) => streamFetch((enqueue, close) => (enqueue(raw), close()));

/** A fetch that never answers until its signal aborts, then rejects with the abort reason. */
const hangingFetch = () =>
  vi.fn(
    (_url: string, init: RequestInit) =>
      new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason))),
  );

const request = {
  baseUrl: 'https://api.example.com/v1/',
  apiKey: 'sk-test',
  model: 'm',
  messages: [{ role: 'user' as const, content: 'hi' }],
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('translateStream request', () => {
  it('posts a streaming chat request to {baseUrl}/chat/completions with the key, without temperature', async () => {
    const fetchMock = replying(delta('ok') + DONE);
    vi.stubGlobal('fetch', fetchMock);

    await translateStream(request);

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.example.com/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test');
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ model: 'm', stream: true, messages: request.messages });
    expect(body).not.toHaveProperty('temperature');
  });

  it('sends temperature 1.3 only to DeepSeek', async () => {
    const fetchMock = replying(delta('ok') + DONE);
    vi.stubGlobal('fetch', fetchMock);

    await translateStream({ ...request, baseUrl: 'https://api.deepseek.com' });

    expect(JSON.parse(String(fetchMock.mock.calls[0]![1].body)).temperature).toBe(1.3);
  });
});

describe('translateStream streaming', () => {
  it('returns the full text and reports progress, even when a Hangul character is split across chunks', async () => {
    const bytes = encoder.encode(delta('안녕하세요') + delta(' 어머님') + DONE);
    const splitAt = bytes.indexOf(0xec) + 1; // inside the first 3-byte Hangul character
    vi.stubGlobal('fetch', streamFetch((enqueue, close) => (enqueue(bytes.slice(0, splitAt)), enqueue(bytes.slice(splitAt)), close())));
    const progress: string[] = [];

    const text = await translateStream({ ...request, onDelta: (t) => progress.push(t) });

    expect(text).toBe('안녕하세요 어머님');
    expect(progress).toEqual(['안녕하세요', '안녕하세요 어머님']);
  });

  it('treats finish_reason "stop" as complete even without [DONE]', async () => {
    const stop = `data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] })}\n\n`;
    vi.stubGlobal('fetch', replying(stop));
    await expect(translateStream(request)).resolves.toBe('ok');
  });

  it('stops reading at finish_reason "stop" even if the connection stays open', async () => {
    const stop = `data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] })}\n\n`;
    vi.stubGlobal('fetch', streamFetch((enqueue) => enqueue(stop)));
    await expect(translateStream(request)).resolves.toBe('ok');
  });

  it.each(['length', 'content_filter'])('rejects finish_reason "%s" as a server error', async (reason) => {
    const cut = `data: ${JSON.stringify({ choices: [{ delta: { content: 'par' }, finish_reason: reason }] })}\n\n`;
    vi.stubGlobal('fetch', replying(cut));
    await expect(translateStream(request)).rejects.toMatchObject({ kind: 'server', detail: `finish_reason: ${reason}` });
  });

  it('rejects an in-stream error payload as a server error', async () => {
    vi.stubGlobal('fetch', replying(delta('a') + `data: ${JSON.stringify({ error: { message: 'overloaded' } })}\n\n`));
    await expect(translateStream(request)).rejects.toMatchObject({ kind: 'server', detail: 'overloaded' });
  });

  it('rejects a stream that ends early with text as a network error (no half sentences)', async () => {
    vi.stubGlobal('fetch', replying(delta('반만')));
    await expect(translateStream(request)).rejects.toMatchObject({ kind: 'network' });
  });

  it('rejects a stream that ends after only keep-alive comments as empty', async () => {
    vi.stubGlobal('fetch', replying(': keep-alive\n\n'));
    await expect(translateStream(request)).rejects.toMatchObject({ kind: 'empty' });
  });

  it('rejects a stream with no text as empty', async () => {
    vi.stubGlobal('fetch', replying(DONE));
    await expect(translateStream(request)).rejects.toMatchObject({ kind: 'empty' });
  });

  it('rejects whitespace-only text as empty', async () => {
    vi.stubGlobal('fetch', replying(delta('  ') + DONE));
    await expect(translateStream(request)).rejects.toMatchObject({ kind: 'empty' });
  });
});

describe('translateStream errors', () => {
  it.each([
    [401, 'auth'],
    [403, 'auth'],
    [402, 'balance'],
    [429, 'rate'],
    [400, 'config'],
    [404, 'config'],
    [422, 'config'],
    [500, 'server'],
    [503, 'server'],
  ])('maps HTTP %i to error kind %s', async (status, kind) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status })));
    await expect(translateStream(request)).rejects.toMatchObject({ kind });
  });

  it('keeps the status and provider message as detail', async () => {
    const body = JSON.stringify({ error: { message: 'Model Not Exist' } });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status: 400 })));
    await expect(translateStream(request)).rejects.toMatchObject({ kind: 'config', detail: 'HTTP 400: Model Not Exist' });
  });

  it('cuts a long provider message to 120 characters', async () => {
    const body = JSON.stringify({ error: { message: 'x'.repeat(300) } });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status: 400 })));
    await expect(translateStream(request)).rejects.toMatchObject({ detail: `HTTP 400: ${'x'.repeat(120)}` });
  });

  it('maps a fetch rejection to a network error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(translateStream(request)).rejects.toEqual(new TranslateError('network'));
  });

  it('maps a body that fails mid-stream to a network error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(new ReadableStream({ pull: (c) => c.error(new TypeError('reset')) })))),
    );
    await expect(translateStream(request)).rejects.toMatchObject({ kind: 'network' });
  });
});

describe('translateStream abort and timeout', () => {
  it('rethrows a caller abort as-is, so the caller can stay silent', async () => {
    vi.stubGlobal('fetch', hangingFetch());
    const caller = new AbortController();
    const pending = translateStream({ ...request, signal: caller.signal });
    caller.abort();
    await expect(pending).rejects.toBe(caller.signal.reason);
  });

  it('rethrows a caller abort that arrives mid-stream', async () => {
    vi.stubGlobal('fetch', streamFetch((enqueue) => enqueue(delta('반쯤'))));
    const caller = new AbortController();
    const error = await translateStream({ ...request, signal: caller.signal, onDelta: () => caller.abort() }).catch(
      (e: unknown) => e,
    );
    expect(caller.signal.aborted).toBe(true);
    expect(error).toBe(caller.signal.reason);
  });

  it('keeps the real HTTP error when its body stalls past the timeout', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init: RequestInit) => {
        const body = new ReadableStream({
          start: (c) => init.signal?.addEventListener('abort', () => c.error(init.signal?.reason)),
        });
        return Promise.resolve(new Response(body, { status: 401 }));
      }),
    );
    const assertion = expect(translateStream(request)).rejects.toMatchObject({ kind: 'auth' });
    await vi.advanceTimersByTimeAsync(25_000);
    await assertion;
  });

  it('does not count keep-alive comments as progress', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      streamFetch((enqueue) => {
        const beat = () => enqueue(': keep-alive\n\n');
        [5_000, 10_000, 15_000, 20_000].forEach((t) => setTimeout(beat, t));
      }),
    );
    const assertion = expect(translateStream(request)).rejects.toMatchObject({ kind: 'timeout' });
    await vi.advanceTimersByTimeAsync(25_000);
    await assertion;
  });

  it('times out with no content for 25 s', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', hangingFetch());
    const assertion = expect(translateStream(request)).rejects.toMatchObject({ kind: 'timeout' });
    await vi.advanceTimersByTimeAsync(25_000);
    await assertion;
  });

  it('restarts the timeout on every piece of content', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', streamFetch((enqueue) => setTimeout(() => enqueue(delta('a')), 10_000)));
    let settled = false;
    const assertion = expect(
      translateStream(request).finally(() => (settled = true)),
    ).rejects.toMatchObject({ kind: 'timeout' });

    await vi.advanceTimersByTimeAsync(30_000);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(5_000);
    await assertion;
  });
});
