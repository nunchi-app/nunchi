import type { AudioInput, EngineEvent, ListenEngine, ListenOptions, ListenState, VoiceControl } from './types';

/** Waits before each reconnect attempt; after the last one Listen gives up. */
export const BACKOFF_MS = [1000, 2000, 4000, 8000, 8000];

export interface ListenDeps {
  openInput(): Promise<AudioInput>;
  createEngine(): ListenEngine;
  options(): ListenOptions;
}

/** Listen lifecycle (design §10): connecting → listening ⇄ reconnecting → failed; paused on interruptions. */
export class ListenController {
  private state: ListenState = 'off';
  private input?: AudioInput;
  private engine?: ListenEngine;
  private attempts = 0;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly deps: ListenDeps,
    private readonly onState: (state: ListenState, detail?: string) => void,
    private readonly onEvent: (event: EngineEvent) => void,
  ) {}

  get current(): ListenState {
    return this.state;
  }

  start(): Promise<void> {
    return this.begin(['off', 'failed']);
  }

  resume(): Promise<void> {
    return this.begin(['paused']);
  }

  pause(reason: string): void {
    if (this.state === 'off' || this.state === 'failed' || this.state === 'paused') return;
    this.halt('paused', reason);
  }

  stop(): void {
    this.halt('off');
  }

  /** Voice memory changes go to the engine that is listening; engines without memory ignore them. */
  control(message: VoiceControl): void {
    this.engine?.control?.(message);
  }

  private async begin(allowedFrom: readonly ListenState[]): Promise<void> {
    if (!allowedFrom.includes(this.state)) return;
    this.attempts = 0;
    await this.connect('connecting');
  }

  private async connect(state: 'connecting' | 'reconnecting'): Promise<void> {
    this.set(state);
    try {
      this.input ??= await this.deps.openInput();
    } catch {
      this.halt('failed', 'mic');
      return;
    }
    this.input.onInterrupt((reason) => this.pause(reason));
    this.engine = this.deps.createEngine();
    this.engine.start(this.input, this.deps.options(), (event) => this.handle(event));
  }

  private handle(event: EngineEvent): void {
    if (event.type === 'state') return event.state === 'listening' ? this.listening(event.recording === true) : this.lost();
    if (event.type === 'error') return this.failure(event.kind);
    this.onEvent(event);
  }

  private listening(recording: boolean): void {
    this.attempts = 0;
    this.set('listening', recording ? 'recording' : undefined);
  }

  private failure(kind: string): void {
    if (kind === 'auth' || kind === 'mic' || kind === 'quota') this.halt('failed', kind);
    else if (kind === 'replaced') this.halt('off', kind);
    // other errors are followed by a close, which reconnects
  }

  private lost(): void {
    if (this.state === 'off' || this.state === 'paused' || this.state === 'failed') return;
    this.engine?.stop();
    const delay = BACKOFF_MS[this.attempts++];
    if (delay === undefined) return this.halt('failed', 'connect');
    this.set('reconnecting');
    this.timer = setTimeout(() => void this.connect('reconnecting'), delay);
  }

  private halt(state: ListenState, detail?: string): void {
    clearTimeout(this.timer);
    this.engine?.stop();
    this.engine = undefined;
    this.input?.stop();
    this.input = undefined;
    this.set(state, detail);
  }

  private set(state: ListenState, detail?: string): void {
    this.state = state;
    this.onState(state, detail);
  }
}
