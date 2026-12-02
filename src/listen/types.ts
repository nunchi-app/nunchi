export type ListenState = 'off' | 'connecting' | 'listening' | 'reconnecting' | 'paused' | 'failed';

/** One utterance by one speaker, updated while spoken and closed once (`final`). */
export interface Segment {
  readonly key: string; // `${session}:${id}`, unique across reconnects
  readonly speaker: string | null; // `${session}:${label}`, or null when the engine cannot tell
  readonly role: 'owner' | 'other' | null;
  readonly language: string;
  readonly text: string;
  readonly final: boolean;
  readonly draft?: string;
  readonly name?: string; // a remembered voice's server-side name
}

/** A remembered voice as the server lists it; `id` is `v1`, `v2`, … */
export interface VoiceInfo {
  readonly id: string;
  readonly name: string;
}

/** A change to the server's voice memory; `speaker` is the PWA key (`ears:v3` or `S1:2`). */
export type VoiceControl =
  | { readonly type: 'remember'; readonly speaker: string; readonly name: string }
  | { readonly type: 'rename'; readonly speaker: string; readonly name: string }
  | { readonly type: 'forget'; readonly speaker: string };

export type EngineErrorKind = 'mic' | 'connect' | 'auth' | 'quota' | 'replaced' | 'engine';

export type EngineEvent =
  | { type: 'state'; state: 'listening' | 'stopped'; recording?: boolean }
  | { type: 'segment'; segment: Segment }
  | { type: 'drop'; key: string }
  | { type: 'speakers'; merge: Readonly<Record<string, string>> }
  | { type: 'voices'; voices?: readonly VoiceInfo[]; error?: string }
  | { type: 'error'; kind: EngineErrorKind; detail?: string };

/** Microphone audio as Int16 frames at the device's native rate. Each `on…` call replaces the previous callback. */
export interface AudioInput {
  readonly sampleRate: number;
  onFrame(callback: (frame: Int16Array) => void): void;
  onInterrupt(callback: (reason: string) => void): void;
  stop(): void;
}

export interface ListenOptions {
  readonly languages: string[];
  readonly maxSpeakers: number;
  /** Word list pieces from Settings; the engines that accept context are told about them. */
  readonly terms: readonly string[];
}

export interface ListenEngine {
  start(input: AudioInput, options: ListenOptions, emit: (event: EngineEvent) => void): void;
  stop(): void;
  control?(message: VoiceControl): void;
}
