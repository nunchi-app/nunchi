import { buildMessages, cleanTranslation, displayText } from './core/prompt';
import { createSerialQueue, type SerialQueue } from './core/queue';
import {
  DEFAULT_SETTINGS,
  loadConversation,
  loadSettings,
  saveConversation,
  saveSettings,
  validateBaseUrl,
  validateSettings,
  type SettingsError,
} from './core/storage';
import { TranslateError, translateStream } from './core/translator';
import type { ErrorKind, Message, Settings, SideId } from './core/types';
import { h, slidersIcon } from './ui/dom';
import { createPane, type Pane, type PaneHandlers } from './ui/pane';
import { createSettingsDialog, type SettingsDialog } from './ui/settings-dialog';

const FIRST_RUN = 'Welcome to Nunchi. Paste an API key to start. DeepSeek is the default; any OpenAI-compatible API works.';
const NEED_KEY = 'Add an API key to start translating.';
const LANGUAGE_CHANGE = 'Changing languages starts a new conversation. Continue?';

export function mountApp(root: HTMLElement, storage: Storage = localStorage): void {
  new NunchiApp(root, storage).mount();
}

class NunchiApp {
  private settings: Settings;
  private messages: readonly Message[];
  private writer: SideId = 'a';
  private readonly streaming = new Map<string, string>();
  private readonly panes: Record<SideId, Pane>;
  private readonly dialog: SettingsDialog;
  private readonly queue: SerialQueue;

  constructor(
    private readonly root: HTMLElement,
    private readonly storage: Storage,
  ) {
    this.settings = loadSettings(storage);
    this.messages = loadConversation(storage);
    const handlers: PaneHandlers = {
      onSend: (side, text) => this.send(side, text),
      onReply: (side) => this.reply(side),
      onRetry: (id) => this.retry(id),
      onOpenSettings: () => this.openSettings(),
    };
    this.panes = { a: createPane('a', handlers), b: createPane('b', handlers) };
    this.dialog = createSettingsDialog({
      onSave: (next, keyReentered) => this.save(next, keyReentered),
      onClear: () => this.clear(),
    });
    this.queue = createSerialQueue((id, signal) => this.translate(id, signal));
  }

  mount(): void {
    this.root.classList.add('table');
    this.root.replaceChildren(this.panes.b.root, seam(() => this.openSettings()), this.panes.a.root);
    document.body.append(this.dialog.root);
    this.applySettings();
    if (!this.settings.apiKey) this.openSettings(FIRST_RUN);
  }

  private send(from: SideId, text: string): void {
    const message: Message = { id: newId(), from, text, translation: '', status: 'pending' };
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
        messages: buildMessages(settings, this.messages, index),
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

  private save(next: Settings, keyReentered: boolean): SettingsError | 'cancelled' | null {
    const error = validateSettings(this.settings, next, keyReentered);
    if (error) return error;
    const languagesChanged = next.langA !== this.settings.langA || next.langB !== this.settings.langB;
    if (languagesChanged && this.messages.length > 0 && !window.confirm(LANGUAGE_CHANGE)) return 'cancelled';
    this.settings = {
      ...next,
      baseUrl: validateBaseUrl(next.baseUrl) ?? DEFAULT_SETTINGS.baseUrl,
      model: next.model || DEFAULT_SETTINGS.model,
    };
    saveSettings(this.settings, this.storage);
    if (languagesChanged) this.clear();
    this.applySettings();
    return null;
  }

  private clear(): void {
    this.queue.clear();
    this.streaming.clear();
    this.messages = [];
    this.persist();
    this.renderAll();
  }

  private showStreaming(id: string, text: string): void {
    if (!this.messages.some((m) => m.id === id)) return;
    this.streaming.set(id, text);
    this.renderMessage(id);
  }

  /** Swaps in a new version of a message, if it still exists (Clear may have removed it). */
  private replace(next: Message): void {
    if (!this.messages.some((m) => m.id === next.id)) return;
    this.streaming.delete(next.id);
    this.messages = this.messages.map((m) => (m.id === next.id ? next : m));
    this.persist();
    this.renderMessage(next.id);
  }

  private openSettings(notice?: string): void {
    this.dialog.open(this.settings, notice);
  }

  private applySettings(): void {
    this.panes.a.configure(this.settings.langA, this.settings.langB);
    this.panes.b.configure(this.settings.langB, this.settings.langA);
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
    this.panes.b.render(this.messages, this.streaming);
  }

  private renderMessage(id: string): void {
    const message = this.messages.find((m) => m.id === id);
    if (!message) return;
    this.panes.a.update(message, this.streaming.get(id));
    this.panes.b.update(message, this.streaming.get(id));
  }

  private persist(): void {
    saveConversation(this.messages, this.storage);
  }
}

const asPending = (m: Message): Message => ({ id: m.id, from: m.from, text: m.text, translation: '', status: 'pending' });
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

function seam(onSettings: () => void): HTMLElement {
  const settings = h('button', { type: 'button', class: 'seam__settings', 'aria-label': 'Settings', title: 'Settings' }, slidersIcon());
  settings.addEventListener('click', onSettings);
  return h('div', { class: 'seam' }, h('span', { class: 'seam__brand' }, 'nunchi', h('span', { lang: 'ko' }, '눈치')), settings);
}

function fadeIn(...elements: HTMLElement[]): void {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  elements.forEach((el) =>
    el.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 280, easing: 'cubic-bezier(.16,1,.3,1)' }),
  );
}
