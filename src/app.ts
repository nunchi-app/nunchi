import { language, type VoiceError } from './core/languages';
import { buildLiveMessages, buildMessages, cleanTranslation, displayText } from './core/prompt';
import { createSerialQueue, type SerialQueue } from './core/queue';
import { renameSpeaker, type SpeakerNames } from './core/speakers';
import { termPieces } from './core/terms';
import {
  DEFAULT_SETTINGS,
  loadConversation,
  loadRoom,
  loadSettings,
  loadSpeakerNames,
  saveConversation,
  saveRoom,
  saveSettings,
  saveSpeakerNames,
  validateBaseUrl,
  validateSettings,
  validateWsUrl,
  type SettingsError,
} from './core/storage';
import { TranslateError, translateStream } from './core/translator';
import { OWNER_FIXABLE, type ErrorKind, type Message, type Settings, type SideId } from './core/types';
import { openMicrophone } from './listen/capture';
import { ListenController, type ListenDeps } from './listen/controller';
import { EarsEngine } from './listen/ears';
import { DeepgramEngine } from './listen/deepgram';
import { SonioxEngine } from './listen/soniox';
import { parsePairingLink } from './listen/pairing';
import { LiveTranslator, type LiveRequest, type LiveResult } from './listen/live-translator';
import { guestStatus, liveEntries, ownerStatus, speakerLabel } from './listen/present';
import { allowedLanguages, route } from './listen/router';
import { coalesce, segmentToMessage } from './listen/turns';
import type { EngineEvent, ListenEngine, ListenState, Segment, VoiceInfo } from './listen/types';
import type { RoomSocketCtor } from './room/connection';
import { RoomHost, type RoomStatus } from './room/host';
import type { FamilyHalf } from './room/remote-half';
import { createPane, type Pane, type PaneHandlers } from './ui/pane';
import { createRoomDialog, type RoomDialog } from './ui/room-dialog';
import { createSeam, type Seam } from './ui/seam';
import { createSettingsDialog, type RememberedVoice, type SettingsDialog } from './ui/settings-dialog';
import { createSpeakerDialog, type SpeakerDialog } from './ui/speaker-dialog';
import { createToast, type Toast } from './ui/toast';

const FIRST_RUN = 'Welcome to Nunchi. Paste an API key to start. DeepSeek is the default; any OpenAI-compatible API works.';
const NEED_KEY = 'Add an API key to start translating.';
const LANGUAGE_CHANGE = 'Changing languages starts a new conversation. Continue?';
const CHOOSE_ENGINE = 'Choose a listening engine under Listening to use the microphone.';
const pairNotice = (url: string) => `Use nunchi-ears at ${new URL(url).host} for listening? Check the address, then press Save.`;

/** Seams for tests and other engines; the defaults open the real microphone and nunchi-ears. */
export type ListenHooks = Partial<Pick<ListenDeps, 'openInput' | 'createEngine'>> & { readonly RoomSocket?: RoomSocketCtor };

export function mountApp(root: HTMLElement, storage: Storage = localStorage, hooks: ListenHooks = {}): void {
  new NunchiApp(root, storage, hooks).mount();
}

class NunchiApp {
  private settings: Settings;
  private messages: readonly Message[];
  private names: SpeakerNames;
  private voices: ReadonlyMap<string, string> = new Map(); // `ears:v3` → remembered name; kept across stops
  private memory = false; // the engine has voice memory (a `voices` list arrived)
  private memorySeen = false; // memory was available at least once this session
  private speakerKey = '';
  private writer: SideId = 'a';
  private readonly streaming = new Map<string, string>();
  private readonly seeds = new Map<string, string>(); // a pending bubble's live translation, until the final one catches up
  private readonly live = new Map<string, Segment>();
  private readonly panes: Record<SideId, Pane>;
  private readonly seam: Seam;
  private readonly dialog: SettingsDialog;
  private readonly speakerDialog: SpeakerDialog;
  private readonly toasts: Record<SideId, Toast>;
  private readonly queue: SerialQueue;
  private readonly liveTranslator: LiveTranslator;
  private readonly listen: ListenController;
  private readonly room: RoomHost;
  private readonly roomDialog: RoomDialog;
  /** The family's half, on this phone and on guest phones. */
  private readonly family: readonly FamilyHalf[];

  constructor(
    private readonly root: HTMLElement,
    private readonly storage: Storage,
    hooks: ListenHooks,
  ) {
    this.settings = loadSettings(storage);
    this.messages = loadConversation(storage);
    this.names = loadSpeakerNames(storage);
    const handlers: PaneHandlers = {
      onSend: (side, text) => this.send(side, text),
      onReply: (side) => this.reply(side),
      onRetry: (id) => this.retry(id),
      onOpenSettings: () => this.openSettings(),
    };
    const ownerSpeakers = {
      label: (key: string) => this.speakerLabel(key),
      onRename: (key: string) => this.rename(key),
    };
    const familySpeakers = {
      label: (key: string) => speakerLabel(key, this.names, language(this.settings.langB).ui, this.voices),
    };
    this.panes = { a: createPane('a', handlers, ownerSpeakers), b: createPane('b', handlers, familySpeakers) };
    this.toasts = { a: createToast(), b: createToast() };
    this.panes.a.root.append(this.toasts.a.root);
    this.panes.b.root.append(this.toasts.b.root);
    this.seam = createSeam({
      onListen: () => this.toggleListen(),
      onSettings: () => this.openSettings(),
      onRoom: () => this.openRoom(),
    });
    this.roomDialog = createRoomDialog({ onRetry: () => this.room.open(), onEnd: () => this.room.end() });
    this.room = new RoomHost({
      relay: () => (this.hasRelay() ? { url: this.settings.earsUrl, token: this.settings.earsToken } : null),
      guestLang: () => this.settings.langB,
      label: familySpeakers.label,
      load: () => loadRoom(storage),
      save: (record) => saveRoom(record, storage),
      onStatus: (status) => this.onRoomStatus(status),
      onJoin: () => this.toasts.a.show(this.ownerUi.room.joined),
      onRetry: (id) => this.retryForGuest(id),
      page: location.origin + location.pathname,
      Socket: hooks.RoomSocket,
    });
    this.family = [this.panes.b, this.room.half];
    this.dialog = createSettingsDialog({
      onSave: (next, keyReentered) => this.save(next, keyReentered),
      onClear: () => this.clear(),
      onForgetVoice: (key) => this.forgetSpeaker(key),
      rememberedVoices: () => this.rememberedVoices(),
    });
    this.speakerDialog = createSpeakerDialog({
      onSave: (name, remember) => this.saveSpeaker(this.speakerKey, name, remember),
      onForget: () => this.forgetSpeaker(this.speakerKey),
    });
    this.queue = createSerialQueue((id, signal) => this.translate(id, signal));
    this.liveTranslator = new LiveTranslator({
      translate: (request) => this.translateLive(request),
      onChange: () => this.renderLive(),
    });
    this.listen = new ListenController(
      {
        openInput: hooks.openInput ?? (() => openMicrophone()),
        createEngine: hooks.createEngine ?? (() => createEngine(this.settings)),
        options: () => ({
          languages: allowedLanguages(this.settings),
          maxSpeakers: this.settings.tableSize,
          terms: termPieces(this.settings.terms),
        }),
      },
      (state, detail) => this.onListenState(state, detail),
      (event) => this.onListenEvent(event),
    );
  }

  mount(): void {
    this.root.classList.add('table');
    this.root.replaceChildren(this.panes.b.root, this.seam.root, this.panes.a.root);
    document.body.append(this.dialog.root, this.speakerDialog.root, this.roomDialog.root);
    this.applySettings();
    this.onListenState('off');
    this.room.resume();
    document.addEventListener('visibilitychange', () => {
      const visible = document.visibilityState === 'visible';
      if (!visible) this.listen.pause('hidden');
      this.room.setVisible(visible);
    });
    if (!this.importPairing() && !this.settings.apiKey) this.openSettings(FIRST_RUN);
  }

  /** A pairing link (QR code) only prefills Settings: the microphone never moves to a new host without Save. */
  private importPairing(): boolean {
    if (!location.hash.includes('ears=')) return false;
    const link = parsePairingLink(location.hash);
    history.replaceState(null, '', location.pathname + location.search); // the token never stays in the URL bar
    if (!link) return false;
    this.dialog.open(this.settings, pairNotice(link.url), { engine: 'ears', earsUrl: link.url, earsToken: link.token });
    return true;
  }

  private send(from: SideId, text: string): void {
    this.add({ id: newId(), from, text, translation: '', status: 'pending' });
  }

  private add(message: Message): void {
    this.messages = [...this.messages, message];
    this.persist();
    this.renderMessage(message.id);
    this.queue.enqueue(message.id);
  }

  private retry(id: string): void {
    const message = this.messages.find((m) => m.id === id);
    if (!message || message.status !== 'error') return;
    this.replace(asPending(message));
    this.queue.enqueue(id);
  }

  /** A guest may retry only what a guest could retry on this phone too. */
  private retryForGuest(id: string): void {
    const error = this.messages.find((m) => m.id === id)?.error;
    if (error && !OWNER_FIXABLE.has(error)) this.retry(id);
  }

  private hasRelay(): boolean {
    return this.settings.earsUrl !== '' && this.settings.earsToken !== '';
  }

  private get ownerUi() {
    return language(this.settings.langA).ui;
  }

  private openRoom(): void {
    this.room.open();
    this.roomDialog.open();
  }

  private onRoomStatus(status: RoomStatus): void {
    this.seam.setRoom(this.hasRelay() ? this.ownerUi.room.title : null, status);
    this.roomDialog.update(status, this.ownerUi);
  }

  private reply(side: SideId): void {
    (document.activeElement as HTMLElement | null)?.blur(); // the tapped button is about to be hidden
    this.writer = side;
    this.applyLayout();
    this.panes[side].focus(); // not the textarea: that would open the keyboard before the phone is turned
    fadeIn(this.panes.a.root, this.panes.b.root);
  }

  private async translate(id: string, signal: AbortSignal): Promise<void> {
    const index = this.messages.findIndex((m) => m.id === id);
    const message = this.messages[index];
    if (!message || message.status !== 'pending') return;
    const settings = this.settings; // a request keeps the settings it started with
    if (!settings.apiKey) {
      this.replace(asFailed(message, 'auth', 'No API key yet'));
      this.openSettings(NEED_KEY);
      return;
    }
    try {
      const raw = await translateStream({
        baseUrl: settings.baseUrl,
        apiKey: settings.apiKey,
        model: settings.model,
        messages: buildMessages(settings, this.messages, index, this.names),
        signal,
        onDelta: (text) => this.showStreaming(id, displayText(text, message.text)),
      });
      const translation = cleanTranslation(raw, message.text);
      this.replace(translation ? asDone(message, translation) : asFailed(message, 'empty'));
    } catch (err) {
      if (signal.aborted) return; // conversation was cleared: nothing left to show
      this.replace(err instanceof TranslateError ? asFailed(message, err.kind, err.detail) : asFailed(message, 'server'));
      if (!(err instanceof TranslateError)) throw err; // a bug, not a network problem: let the queue report it
    }
  }

  /** One live caption request: the partial so far, translated like the final it will become. */
  private async translateLive(request: LiveRequest): Promise<string> {
    const settings = this.settings; // a request keeps the settings it started with
    const live = segmentToMessage(request.segment, route(request.segment, settings.langB), request.segment.key);
    if (!settings.apiKey || !live) return '';
    const raw = await translateStream({
      baseUrl: settings.baseUrl,
      apiKey: settings.apiKey,
      model: settings.model,
      messages: buildLiveMessages(settings, this.messages, live, this.names),
      signal: request.signal,
      onDelta: (text) => request.onDelta(displayText(text, request.segment.text)),
    });
    return cleanTranslation(raw, request.segment.text);
  }

  private toggleListen(): void {
    if (this.settings.engine === 'off') return this.openSettings(CHOOSE_ENGINE);
    const state = this.listen.current;
    if (state === 'off' || state === 'failed') void this.listen.start();
    else if (state === 'paused') void this.listen.resume();
    else this.listen.stop();
  }

  private onListenState(state: ListenState, detail?: string): void {
    this.seam.setListen(state);
    this.panes.a.setListen(ownerStatus(state, detail, language(this.settings.langA).ui, listenSource(this.settings)));
    const guest = guestStatus(state, language(this.settings.langB).ui, detail);
    this.family.forEach((half) => half.setListen(guest));
    if (state !== 'listening') this.memory = false; // a reconnect must re-announce memory; names stay
    if (state === 'listening' || this.live.size === 0) return;
    this.live.clear(); // open captions belong to a stream that is gone
    this.liveTranslator.clear();
    this.seeds.clear();
    this.renderLive();
  }

  private onListenEvent(event: EngineEvent): void {
    if (event.type === 'segment') return this.onSegment(event.segment);
    if (event.type === 'drop') {
      this.live.delete(event.key);
      this.liveTranslator.drop(event.key);
      return this.renderLive();
    }
    if (event.type === 'speakers') this.mergeSpeakers(event.merge);
    if (event.type === 'voices') {
      if (event.error) return this.voiceError(event.error);
      if (event.voices) this.setVoices(event.voices);
    }
  }

  private onSegment(segment: Segment): void {
    if (segment.name && segment.speaker) this.rememberSegmentName(segment.speaker, segment.name);
    if (!segment.final) {
      this.live.set(segment.key, segment);
      this.liveTranslator.update(segment);
      return this.renderLive();
    }
    const seed = this.liveTranslator.finish(segment.key);
    this.live.delete(segment.key);
    this.renderLive();
    const message = segmentToMessage(segment, route(segment, this.settings.langB), newId());
    if (message) this.addVoice(message, canSeed(seed, segment.language) ? seed : undefined);
  }

  /** A busy table: the same speaker's next sentence joins their message still waiting for translation. */
  private addVoice(message: Message, seed?: LiveResult): void {
    const merged = coalesce(this.messages, message, (id) => this.queue.isWaiting(id) && !this.room.isBeforeRoom(id));
    if (!merged) {
      if (seed) this.rememberSeed(message.id, seed.text); // before the first render, so the bubble never flickers
      return this.add(message);
    }
    this.messages = merged;
    this.persist();
    this.renderMessage(merged[merged.length - 1]!.id);
  }

  /** Shows a live translation in a pending bubble until the final one's first token replaces it. */
  private rememberSeed(id: string, text: string): void {
    this.streaming.set(id, text);
    this.seeds.set(id, text);
  }

  /** When the engine merges two labels, a name moves to the surviving label (old messages keep theirs). */
  private mergeSpeakers(merge: Readonly<Record<string, string>>): void {
    const next = Object.entries(merge).reduce<SpeakerNames>((names, [from, to]) => {
      if (to.startsWith('ears:')) return renameSpeaker(names, from, ''); // the remembered name comes from the server
      if (from.startsWith('ears:')) return names; // forgotten: the session label starts unnamed
      const name = names[from];
      return name && !names[to] ? renameSpeaker(names, to, name) : names;
    }, this.names);
    const forgotten = Object.keys(merge).filter((from) => from.startsWith('ears:'));
    const voices = this.forgetVoices(forgotten);
    const namesChanged = next !== this.names;
    const voicesChanged = voices !== this.voices;
    this.names = next;
    this.voices = voices;
    if (namesChanged) saveSpeakerNames(next, this.storage);
    if (namesChanged || voicesChanged) this.renderAll();
  }

  private voiceError(error: string): void {
    const errors = language(this.settings.langA).ui.voiceErrors;
    this.toasts.a.show(errors[error as VoiceError]);
  }

  private setVoices(voices: readonly VoiceInfo[]): void {
    this.voices = new Map(voices.map((voice) => [`ears:${voice.id}`, voice.name]));
    this.memory = true;
    this.memorySeen = true;
    this.renderAll();
    this.renderLive();
  }

  private rememberSegmentName(key: string, name: string): void {
    this.voices = new Map(this.voices).set(key, name);
  }

  private forgetVoices(keys: readonly string[]): ReadonlyMap<string, string> {
    if (keys.length === 0) return this.voices;
    const voices = new Map(this.voices);
    keys.forEach((key) => voices.delete(key));
    return voices;
  }

  private rememberedVoices(): readonly RememberedVoice[] {
    if (!this.memorySeen) return [];
    return [...this.voices]
      .filter(([key]) => key.startsWith('ears:'))
      .map(([key, name]) => ({ key, name }));
  }

  /** Remembered voices belong to nunchi-ears; another engine starts with an empty list. */
  private clearVoiceMemory(): void {
    this.memorySeen = false;
    const voices = new Map(this.voices);
    for (const key of voices.keys()) if (key.startsWith('ears:')) voices.delete(key);
    this.voices = voices;
    this.renderLive();
  }

  // The server owns the resulting names; its next voices list updates the labels.
  private rememberVoice(key: string, name: string): void {
    this.listen.control({ type: 'remember', speaker: key, name });
  }

  private forgetVoice(key: string): void {
    this.listen.control({ type: 'forget', speaker: key });
  }

  private renameVoice(key: string, name: string): void {
    this.listen.control({ type: 'rename', speaker: key, name });
  }

  private rename(key: string): void {
    const remembered = key.startsWith('ears:');
    const named = this.voices.get(key) ?? this.names[key];
    this.speakerKey = key;
    this.speakerDialog.open({
      name: named ?? '',
      remembered,
      canRemember: this.memory && !remembered,
      ui: language(this.settings.langA).ui,
    });
  }

  private saveSpeaker(key: string, name: string, remember: boolean): void {
    if (key.startsWith('ears:')) return this.renameVoice(key, name); // the server renames a remembered voice
    this.names = renameSpeaker(this.names, key, name); // an empty name clears it, as before
    saveSpeakerNames(this.names, this.storage);
    this.renderAll();
    this.renderLive();
    if (remember) this.rememberVoice(key, name); // shown at once; the server's list confirms it
  }

  private forgetSpeaker(key: string): void {
    const ui = language(this.settings.langA).ui;
    if (!window.confirm(ui.forgetConfirm.replace('{name}', this.speakerLabel(key)))) return;
    this.forgetVoice(key);
  }

  private speakerLabel(key: string): string {
    return speakerLabel(key, this.names, language(this.settings.langA).ui, this.voices);
  }

  private save(next: Settings, keyReentered: boolean): SettingsError | 'cancelled' | null {
    const error = validateSettings(this.settings, next, keyReentered);
    if (error) return error;
    const languagesChanged = next.langA !== this.settings.langA || next.langB !== this.settings.langB;
    if (languagesChanged && this.messages.length > 0 && !window.confirm(LANGUAGE_CHANGE)) return 'cancelled';
    const previous = this.settings;
    this.settings = normalize(next);
    saveSettings(this.settings, this.storage);
    if (previous.engine !== this.settings.engine) this.clearVoiceMemory(); // another engine's voice names mean nothing here
    if (listeningChanged(previous, this.settings)) this.listen.stop(); // the next tap uses the new engine settings
    if (languagesChanged) this.clear();
    this.applySettings();
    if (previous.earsUrl !== this.settings.earsUrl || previous.earsToken !== this.settings.earsToken) this.room.relayChanged();
    return null;
  }

  private clear(): void {
    this.queue.clear();
    this.liveTranslator.clear();
    this.streaming.clear();
    this.seeds.clear();
    this.messages = [];
    this.names = {};
    this.live.clear();
    this.persist();
    saveSpeakerNames(this.names, this.storage);
    this.room.cleared();
    this.renderAll();
    this.renderLive();
  }

  private showStreaming(id: string, text: string): void {
    if (!this.messages.some((m) => m.id === id)) return;
    const seed = this.seeds.get(id);
    if (seed !== undefined && text.length < seed.length) return; // the live translation still says more
    this.seeds.delete(id);
    this.streaming.set(id, text);
    this.renderMessage(id);
  }

  /** Swaps in a new version of a message, if it still exists (Clear may have removed it). */
  private replace(next: Message): void {
    if (!this.messages.some((m) => m.id === next.id)) return;
    this.streaming.delete(next.id);
    this.seeds.delete(next.id);
    this.messages = this.messages.map((m) => (m.id === next.id ? next : m));
    this.persist();
    this.renderMessage(next.id);
  }

  private openSettings(notice?: string): void {
    this.dialog.open(this.settings, notice);
  }

  private applySettings(): void {
    this.panes.a.configure(this.settings.langA, this.settings.langB);
    this.family.forEach((half) => half.configure(this.settings.langB, this.settings.langA));
    this.onRoomStatus(this.room.status);
    this.applyLayout();
    this.renderAll();
  }

  private applyLayout(): void {
    Object.assign(this.root.dataset, {
      writer: this.writer,
      flip: String(this.settings.flipTop),
      scale: String(this.settings.textScale),
    });
    this.panes.a.setPosition(this.writer === 'a' ? 'bottom' : 'top');
    this.panes.b.setPosition(this.writer === 'b' ? 'bottom' : 'top');
  }

  private renderAll(): void {
    this.panes.a.render(this.messages, this.streaming);
    this.family.forEach((half) => half.render(this.messages, this.streaming));
  }

  private renderMessage(id: string): void {
    const message = this.messages.find((m) => m.id === id);
    if (!message) return;
    this.panes.a.update(message, this.streaming.get(id));
    this.family.forEach((half) => half.update(message, this.streaming.get(id)));
  }

  /** Captions still being spoken show on both halves in the reader's language, source under it (design §4). */
  private renderLive(): void {
    const langB = this.settings.langB;
    const live = [...this.live.values()];
    const translation = (key: string) => this.liveTranslator.translation(key);
    this.panes.a.renderLive(liveEntries(live, 'a', langB, (key) => this.speakerLabel(key), translation));
    const label = (key: string) => speakerLabel(key, this.names, language(langB).ui, this.voices);
    const entries = liveEntries(live, 'b', langB, label, translation);
    this.family.forEach((half) => half.renderLive(entries));
  }

  private persist(): void {
    saveConversation(this.messages, this.storage);
  }
}

const LISTENING_FIELDS = [
  'engine',
  'earsUrl',
  'earsToken',
  'sonioxKey',
  'deepgramKey',
  'speaks',
  'tableSize',
  'terms',
] as const;
const listeningChanged = (a: Settings, b: Settings) =>
  LISTENING_FIELDS.some((field) => JSON.stringify(a[field]) !== JSON.stringify(b[field]));

const CLOUD_NAMES: Partial<Record<Settings['engine'], string>> = { soniox: 'Soniox', deepgram: 'Deepgram' };

/** The owner's status line names a cloud engine; nunchi-ears shows its address instead. */
const listenSource = (settings: Settings): string => CLOUD_NAMES[settings.engine] ?? settings.earsUrl;

function createEngine(settings: Settings): ListenEngine {
  if (settings.engine === 'soniox') return new SonioxEngine(settings.sonioxKey, settings.scene);
  if (settings.engine === 'deepgram') return new DeepgramEngine(settings.deepgramKey);
  return new EarsEngine(settings.earsUrl, settings.earsToken);
}

/** Settings as stored: normalized addresses, and spoken languages that never include the guest language. */
function normalize(next: Settings): Settings {
  const speaks = next.speaks.filter((code) => code !== next.langB);
  return {
    ...next,
    baseUrl: validateBaseUrl(next.baseUrl) ?? DEFAULT_SETTINGS.baseUrl,
    earsUrl: validateWsUrl(next.earsUrl) ?? '',
    speaks: speaks.length > 0 ? speaks : [next.langA],
  };
}

/** A live translation may seed the final's bubble only when it was for the same language and is not empty. */
const canSeed = (seed: LiveResult | undefined, language: string): seed is LiveResult =>
  seed !== undefined && seed.language === language && seed.text.length > 0;

const voiceFields = (m: Message) => ({ ...(m.speaker && { speaker: m.speaker }), ...(m.lang && { lang: m.lang }) });
const asPending = (m: Message): Message => ({
  id: m.id,
  from: m.from,
  text: m.text,
  ...voiceFields(m),
  translation: '',
  status: 'pending',
});
const asDone = (m: Message, translation: string): Message => ({ ...asPending(m), translation, status: 'done' });
const asFailed = (m: Message, error: ErrorKind, detail?: string): Message => ({
  ...asPending(m),
  status: 'error',
  error,
  ...(detail && { detail }),
});

// shortcut: randomUUID is missing on iOS < 15.4; the fallback is unique enough for one device's chat log.
const newId = (): string =>
  typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

function fadeIn(...elements: HTMLElement[]): void {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  elements.forEach((el) =>
    el.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 280, easing: 'cubic-bezier(.16,1,.3,1)' }),
  );
}
