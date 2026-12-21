import { CloudEngine, type Dial, type Raw, type Read, type Token } from './cloud';
import type { AudioInput, EngineErrorKind, ListenOptions } from './types';

const WS_URL = 'wss://api.deepgram.com/v1/listen';
/** Pre-recorded route: it allows browser origins, so it can tell why a stream handshake was refused. */
const CHECK_URL = 'https://api.deepgram.com/v1/listen?model=nova-3';
const CHECK_TIMEOUT_MS = 10_000;
const END: Token = { text: '<end>', final: true };

/**
 * Deepgram Nova-3 real-time speech-to-text (design docs/designs/deepgram_engine_design.md). The controller creates
 * one engine per connection, so the word times below always belong to the current stream.
 */
export class DeepgramEngine extends CloudEngine {
  protected readonly source = 'deepgram';
  protected readonly endMessage = JSON.stringify({ type: 'CloseStream' });
  /** End time of the last final word, to tell whether an UtteranceEnd came before its words were final. */
  private lastFinalEnd = 0;
  private pendingEnd?: number;

  /** The key travels as the `token` subprotocol: a browser cannot set headers on a WebSocket. */
  protected dial(input: AudioInput, options: ListenOptions): Promise<Dial> {
    return Promise.resolve({
      url: listenUrl(input.sampleRate, options.languages, options.terms),
      protocols: ['token', this.apiKey],
    });
  }

  protected read(message: Raw): Read {
    switch (message.type) {
      case 'Results':
        return { tokens: message.is_final === true ? this.finalTokens(words(message)) : words(message).map((w) => w.token) };
      case 'UtteranceEnd':
        return this.utteranceEnd(message.last_word_end);
      case 'Metadata':
        return { finished: true };
      case 'Error':
        return { error: 'engine', detail: errorDetail(message) };
      default:
        return null;
    }
  }

  /** The browser cannot see why a handshake failed, so one plain request asks with the same key. */
  protected async unopened(abort: AbortController): Promise<EngineErrorKind | null> {
    const timeout = setTimeout(() => abort.abort(), CHECK_TIMEOUT_MS);
    try {
      const response = await this.fetchImpl(CHECK_URL, {
        method: 'POST',
        headers: { Authorization: `Token ${this.apiKey}`, 'Content-Type': 'audio/wav' },
        body: '',
        signal: abort.signal,
      });
      return checkKind(response.status);
    } catch {
      return 'connect';
    } finally {
      clearTimeout(timeout);
    }
  }

  private finalTokens(list: readonly Word[]): Token[] {
    const tokens = list.map((w) => ({ ...w.token, final: true }));
    for (const w of list) if (w.end !== undefined) this.lastFinalEnd = Math.max(this.lastFinalEnd, w.end);
    const pending = this.pendingEnd;
    if (pending === undefined) return tokens;
    this.pendingEnd = undefined;
    const before = list.filter((w) => w.end === undefined || w.end <= pending).length;
    return [...tokens.slice(0, before), END, ...tokens.slice(before)];
  }

  /** `-1` means nothing new since the last close; a later end than the last final word waits for that final. */
  private utteranceEnd(lastWordEnd: unknown): Read {
    if (typeof lastWordEnd !== 'number' || lastWordEnd === -1) return null;
    if (lastWordEnd <= this.lastFinalEnd) return { tokens: [END] };
    this.pendingEnd = lastWordEnd;
    return null;
  }
}

interface Word {
  readonly token: Token;
  readonly end?: number;
}

/** Words of a Results message as tokens; the leading space separates words (emitted text is trimmed). */
function words(message: Raw): Word[] {
  const raw = firstAlternative(message)?.words;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    const word = toWord(entry);
    return word ? [word] : [];
  });
}

function firstAlternative(message: Raw): Raw | undefined {
  const channel = message.channel as Raw | undefined;
  const alternatives = channel?.alternatives;
  return Array.isArray(alternatives) ? (alternatives[0] as Raw | undefined) : undefined;
}

function toWord(raw: unknown): Word | null {
  if (!raw || typeof raw !== 'object') return null;
  const { word, punctuated_word, speaker, language, end } = raw as Raw;
  if (typeof word !== 'string') return null;
  const text = typeof punctuated_word === 'string' ? punctuated_word : word;
  return {
    token: {
      text: ` ${text}`,
      final: false,
      ...(typeof speaker === 'number' && { speaker: String(speaker + 1) }),
      ...(typeof language === 'string' && { language: language.replace(/-.*$/su, '').toLowerCase() }),
    },
    ...(typeof end === 'number' && { end }),
  };
}

function errorDetail(message: Raw): string {
  if (typeof message.description === 'string') return message.description;
  return typeof message.message === 'string' ? message.message : '';
}

// shortcut: if Deepgram checks the body before the balance, a drained account reads as connect; switch to its balance API if owners hit it
function checkKind(status: number): EngineErrorKind {
  if (status === 401 || status === 403) return 'auth';
  if (status === 402) return 'quota';
  return 'connect';
}

/** Nova-3 multilingual: Korean, English and Turkish in one stream, with speakers and 1 s utterance ends. */
export function listenUrl(sampleRate: number, languages: readonly string[], terms: readonly string[]): string {
  const params = new URLSearchParams({ model: 'nova-3', language: 'multi' });
  for (const code of languages) params.append('language_hint', code);
  for (const term of keyterms(terms)) params.append('keyterm', term);
  const rest: Record<string, string> = {
    encoding: 'linear16',
    sample_rate: String(sampleRate),
    channels: '1',
    interim_results: 'true',
    endpointing: '100',
    utterance_end_ms: '1000',
    diarize: 'true',
    punctuate: 'true',
    mip_opt_out: 'true', // the table's voices: without this Deepgram keeps the audio to train its models
  };
  for (const [name, value] of Object.entries(rest)) params.append(name, value);
  return `${WS_URL}?${params.toString()}`;
}

const KEYTERM_MAX = 20;
const KEYTERM_CHARS = 300;

// shortcut: limits not checked against a live key; raise them once a real stream with Hangul keyterms is seen to work
function keyterms(terms: readonly string[]): string[] {
  const kept: string[] = [];
  let length = 0;
  for (const term of terms.slice(0, KEYTERM_MAX)) {
    if (length + term.length > KEYTERM_CHARS) break;
    kept.push(term);
    length += term.length;
  }
  return kept;
}
