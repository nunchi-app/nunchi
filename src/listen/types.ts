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
}

export type EngineErrorKind = 'mic' | 'connect' | 'auth' | 'replaced' | 'engine';

export type EngineEvent =
  | { type: 'state'; state: 'listening' | 'stopped'; recording?: boolean }
  | { type: 'segment'; segment: Segment }
  | { type: 'drop'; key: string }
  | { type: 'speakers'; merge: Readonly<Record<string, string>> }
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
}

export interface ListenEngine {
  start(input: AudioInput, options: ListenOptions, emit: (event: EngineEvent) => void): void;
  stop(): void;
}
