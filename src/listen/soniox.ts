import { CloudEngine, type CloudDeps, type Dial, type Raw, type Read, type Token } from './cloud';
import type { SocketLike } from './socket';
import type { AudioInput, EngineErrorKind, ListenOptions } from './types';

export type { SocketCtor } from './cloud';
export type SonioxDeps = CloudDeps;

const KEY_URL = 'https://api.soniox.com/v1/auth/temporary-api-key';
const WS_URL = 'wss://stt-rt.soniox.com/transcribe-websocket';
const KEY_TIMEOUT_MS = 10_000;
const KEY_EXPIRY_S = 60;
const MAX_ENDPOINT_DELAY_MS = 1_000;

/** Soniox error types that halt Listen like a wrong key; everything else reconnects. */
const AUTH_ERRORS: readonly string[] = ['unauthenticated', 'permission_denied'];
const QUOTA_ERRORS: readonly string[] = [
  'organization_balance_exhausted',
  'limit_exceeded',
  'max_concurrent_connections_reached',
  'max_duration_reached',
];

function errorKind(type: string): EngineErrorKind {
  if (AUTH_ERRORS.includes(type)) return 'auth';
  if (QUOTA_ERRORS.includes(type)) return 'quota';
  return 'engine';
}

/** Soniox real-time speech-to-text (design docs/designs/soniox_engine_design.md). One connection per start(). */
export class SonioxEngine extends CloudEngine {
  protected readonly source = 'soniox';
  protected readonly endMessage = '';

  constructor(
    apiKey: string,
    private readonly context: string,
    deps: CloudDeps = {},
  ) {
    super(apiKey, deps);
  }

  /** A single-use temporary key: the long-lived key never goes into a browser WebSocket. */
  protected async dial(_input: AudioInput, _options: ListenOptions, abort: AbortController): Promise<Dial> {
    const timeout = setTimeout(() => abort.abort(), KEY_TIMEOUT_MS);
    try {
      const response = await this.fetchImpl(KEY_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ usage_type: 'transcribe_websocket', expires_in_seconds: KEY_EXPIRY_S, single_use: true }),
        signal: abort.signal,
      });
      if (response.status === 401 || response.status === 403) return { error: 'auth' };
      if (!response.ok) return { error: 'connect' };
      return readKey(await response.json());
    } catch {
      return { error: 'connect' };
    } finally {
      clearTimeout(timeout);
    }
  }

  protected configure(socket: SocketLike, input: AudioInput, options: ListenOptions): void {
    socket.send(JSON.stringify(config(input, options, this.context)));
  }

  protected read(message: Raw): Read {
    if (typeof message.error_type === 'string') {
      const detail = typeof message.error_message === 'string' ? message.error_message : '';
      return { error: errorKind(message.error_type), detail };
    }
    if (message.finished === true) return { finished: true };
    return { tokens: tokenList(message.tokens) };
  }
}

function tokenList(raw: unknown): Token[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    const token = toToken(entry);
    return token ? [token] : [];
  });
}

function toToken(raw: unknown): Token | null {
  if (!raw || typeof raw !== 'object') return null;
  const { text, is_final, speaker, language } = raw as Raw;
  if (typeof text !== 'string') return null;
  return {
    text,
    final: is_final === true,
    ...(speaker !== undefined && speaker !== null && { speaker: String(speaker) }),
    ...(typeof language === 'string' && { language }),
  };
}

function readKey(raw: unknown): Dial {
  const key = raw && typeof raw === 'object' ? (raw as Raw).api_key : undefined;
  return typeof key === 'string' && key.length > 0 ? { url: WS_URL, protocols: ['soniox-api-key', key] } : { error: 'connect' };
}

function config(input: AudioInput, options: ListenOptions, context: string) {
  const scene = context.trim();
  const contextParts = {
    ...(scene ? { text: scene } : {}),
    ...(options.terms.length > 0 ? { terms: options.terms } : {}),
  };
  return {
    model: 'stt-rt-v6',
    audio_format: 'pcm_s16le',
    sample_rate: input.sampleRate,
    num_channels: 1,
    language_hints: options.languages,
    enable_language_identification: true,
    enable_speaker_diarization: true,
    enable_endpoint_detection: true,
    max_endpoint_delay_ms: MAX_ENDPOINT_DELAY_MS,
    ...(Object.keys(contextParts).length > 0 ? { context: contextParts } : {}),
  };
}
