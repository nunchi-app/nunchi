import { createSseParser, type SseEvent } from './sse';
import type { ChatMessage, ErrorKind } from './types';

export class TranslateError extends Error {
  constructor(
    readonly kind: ErrorKind,
    readonly detail?: string,
  ) {
    super(`translation failed: ${kind}`);
    this.name = 'TranslateError';
  }
}

export interface TranslateRequest {
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: ChatMessage[];
  signal?: AbortSignal;
  /** Called with the full text received so far, after every piece of content. */
  onDelta?: (textSoFar: string) => void;
}

/** DeepSeek's published guidance for translation; other providers keep their default. */
const DEEPSEEK_TEMPERATURE = 1.3;
/** A request with no new content for this long is abandoned (covers queued keep-alive streams). */
export const IDLE_TIMEOUT_MS = 25_000;
const DETAIL_MAX = 120;

export async function translateStream(req: TranslateRequest): Promise<string> {
  const controller = new AbortController();
  const idle = idleTimer(controller);
  const unlink = forwardAbort(req.signal, controller);
  try {
    const response = await post(req, controller.signal);
    if (!response.ok) throw new TranslateError(errorKindFor(response.status), await detailOf(response));
    return await readStream(response, controller.signal, (text) => {
      idle.restart();
      req.onDelta?.(text);
    });
  } catch (err) {
    // An HTTP error already found keeps its kind even if reading its body then timed out.
    if (!(err instanceof TranslateError) && idle.fired()) throw new TranslateError('timeout');
    throw err;
  } finally {
    idle.stop();
    unlink();
  }
}

/** Aborts after IDLE_TIMEOUT_MS without new content; `fired()` tells a timeout apart from a caller abort. */
function idleTimer(controller: AbortController) {
  const reason = new Error('idle timeout');
  let timer: ReturnType<typeof setTimeout> | undefined;
  const restart = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(reason), IDLE_TIMEOUT_MS);
  };
  restart();
  return { restart, stop: () => clearTimeout(timer), fired: () => controller.signal.reason === reason };
}

function forwardAbort(signal: AbortSignal | undefined, controller: AbortController): () => void {
  if (!signal) return () => undefined;
  const forward = () => controller.abort(signal.reason);
  if (signal.aborted) forward();
  signal.addEventListener('abort', forward, { once: true });
  return () => signal.removeEventListener('abort', forward);
}

async function post(req: TranslateRequest, signal: AbortSignal): Promise<Response> {
  const body = { model: req.model, messages: req.messages, stream: true, ...temperatureFor(req.baseUrl) };
  try {
    return await fetch(`${req.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${req.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    throw signal.aborted ? err : new TranslateError('network');
  }
}

interface StreamState {
  text: string;
  complete: boolean;
}

async function readStream(response: Response, signal: AbortSignal, onDelta: (text: string) => void): Promise<string> {
  if (!response.body) throw new TranslateError('empty');
  const reader = response.body.getReader();
  const state: StreamState = { text: '', complete: false };
  try {
    await pump(reader, (events) => events.forEach((e) => applyEvent(state, e, onDelta)), () => state.complete);
  } catch (err) {
    throw err instanceof TranslateError || signal.aborted ? err : new TranslateError('network');
  } finally {
    reader.cancel().catch(() => undefined); // frees the connection; nothing to report after we are done
  }
  return finalText(state);
}

/** Feeds decoded chunks to the SSE parser until the stream completes or ends. */
async function pump(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  apply: (events: SseEvent[]) => void,
  complete: () => boolean,
): Promise<void> {
  const decoder = new TextDecoder(); // stream mode keeps multi-byte characters intact across chunks
  const parser = createSseParser();
  while (!parser.done && !complete()) {
    const { value, done } = await reader.read();
    if (done) break;
    apply(parser.push(decoder.decode(value, { stream: true })));
  }
  apply(parser.push(decoder.decode()));
  apply(parser.flush());
}

function applyEvent(state: StreamState, event: SseEvent, onDelta: (text: string) => void): void {
  switch (event.type) {
    case 'delta':
      state.text += event.text;
      onDelta(state.text);
      return;
    case 'finish':
      if (event.reason !== 'stop') throw new TranslateError('server', `finish_reason: ${event.reason}`);
      state.complete = true;
      return;
    case 'error':
      throw new TranslateError('server', event.message.slice(0, DETAIL_MAX));
    case 'done':
      state.complete = true;
  }
}

/** A stream that ended before completing never yields half a sentence. */
function finalText(state: StreamState): string {
  if (!state.complete) throw new TranslateError(state.text.trim() ? 'network' : 'empty');
  if (!state.text.trim()) throw new TranslateError('empty');
  return state.text;
}

function temperatureFor(baseUrl: string): { temperature?: number } {
  try {
    return new URL(baseUrl).hostname === 'api.deepseek.com' ? { temperature: DEEPSEEK_TEMPERATURE } : {};
  } catch {
    return {};
  }
}

function errorKindFor(status: number): ErrorKind {
  if (status === 401 || status === 403) return 'auth';
  if (status === 402) return 'balance';
  if (status === 429) return 'rate';
  if (status >= 400 && status < 500) return 'config';
  return 'server';
}

async function detailOf(response: Response): Promise<string> {
  const message = await response
    .json()
    .then((json: { error?: { message?: unknown } }) => json?.error?.message)
    .catch(() => undefined);
  return message ? `HTTP ${response.status}: ${String(message).slice(0, DETAIL_MAX)}` : `HTTP ${response.status}`;
}
