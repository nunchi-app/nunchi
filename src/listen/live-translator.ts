import type { Segment } from './types';

export interface LiveRequest {
  key: string;
  segment: Segment;
  signal: AbortSignal;
  onDelta(textSoFar: string): void;
}

export interface LiveTranslatorDeps {
  translate(request: LiveRequest): Promise<string>;
  onChange(key: string): void;
}

export interface LiveResult {
  text: string;
  language: string;
}

interface KeyState {
  segment: Segment;
  /** The text of the last request, to tell whether the newest partial grew enough for another one. */
  lastRequest: string | null;
  shown?: string;
  language?: string;
  controller?: AbortController;
  queued: boolean;
}

/**
 * Translates live captions while someone talks: at most one request per key, at most `maxInFlight` in
 * total, and the newest text wins. Finals keep their own serial queue (design §4).
 */
export class LiveTranslator {
  private readonly states = new Map<string, KeyState>();
  private queue: readonly string[] = [];
  private inFlight = 0;

  constructor(
    private readonly deps: LiveTranslatorDeps,
    private readonly maxInFlight = 2,
  ) {}

  /** A partial arrived: remember it, and ask for a translation once the newest text grew enough. */
  update(segment: Segment): void {
    const state = this.states.get(segment.key) ?? { segment, lastRequest: null, queued: false };
    state.segment = segment;
    this.states.set(segment.key, state);
    if (state.controller || state.queued || !wantsRequest(state)) return;
    this.request(state);
  }

  /** The translation shown for a key, streamed text included; undefined until the first piece arrives. */
  translation(key: string): string | undefined {
    return this.states.get(key)?.shown;
  }

  /** The final arrived: abort, forget the key, and hand its last translation to the pending bubble. */
  finish(key: string): LiveResult | undefined {
    const state = this.states.get(key);
    if (!state) return undefined;
    this.forget(key, state);
    return state.shown === undefined || state.language === undefined
      ? undefined
      : { text: state.shown, language: state.language };
  }

  drop(key: string): void {
    const state = this.states.get(key);
    if (state) this.forget(key, state);
  }

  clear(): void {
    for (const [key, state] of [...this.states]) this.forget(key, state);
  }

  /** Aborts the key's request (if any) and drops its waiting place; a late result is ignored. */
  private forget(key: string, state: KeyState): void {
    this.states.delete(key);
    if (state.queued) this.queue = this.queue.filter((queued) => queued !== key);
    state.controller?.abort();
  }

  private request(state: KeyState): void {
    if (this.inFlight < this.maxInFlight) return this.start(state);
    this.enqueue(state);
  }

  private enqueue(state: KeyState): void {
    if (state.queued) return;
    state.queued = true;
    this.queue = [...this.queue, state.segment.key];
  }

  private start(state: KeyState): void {
    const key = state.segment.key;
    const segment = state.segment;
    const controller = new AbortController();
    state.queued = false;
    state.controller = controller;
    state.lastRequest = segment.text;
    state.language = segment.language;
    this.inFlight += 1;
    const current = () => this.states.get(key) === state && state.controller === controller;
    // Empty text (no key yet, a half-received tag) never replaces what is shown.
    const show = (text: string) => {
      if (!current() || !text) return;
      state.shown = text;
      this.deps.onChange(key);
    };
    Promise.resolve()
      .then(() =>
        this.deps.translate({
          key,
          segment,
          signal: controller.signal,
          onDelta: (text) => show(text),
        }),
      )
      .then(
        (text) => show(text),
        () => undefined, // silent: the previous translation stays
      )
      .finally(() => {
        if (state.controller === controller) state.controller = undefined;
        this.inFlight -= 1;
        // A follow-up joins the queue behind keys that were already waiting, then the freed slot goes FIFO.
        if (this.states.get(key) === state && wantsRequest(state)) this.enqueue(state);
        this.pump();
      });
  }

  /** Starts waiting keys in FIFO order while the total has room. */
  private pump(): void {
    while (this.inFlight < this.maxInFlight && this.queue.length > 0) {
      const [key, ...rest] = this.queue;
      this.queue = rest;
      const state = key === undefined ? undefined : this.states.get(key);
      if (!state) continue;
      state.queued = false;
      if (!state.controller) this.start(state);
    }
  }
}

const wantsRequest = (state: KeyState): boolean =>
  state.lastRequest === null || grewEnough(state.segment.text, state.lastRequest);

/** At least one more word, or at least four more characters, than the text of the last request. */
function grewEnough(next: string, last: string): boolean {
  return words(next) > words(last) || next.length >= last.length + 4;
}

const words = (text: string): number => text.trim().split(/\s+/u).filter(Boolean).length;
