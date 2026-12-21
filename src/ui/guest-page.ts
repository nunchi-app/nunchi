import { language } from '../core/languages';
import { TEXT_SCALES } from '../core/types';
import type { RoomSocketCtor } from '../room/connection';
import { RoomGuest, type GuestStatus } from '../room/guest';
import type { RoomLink } from '../room/link';
import type { HostMessage, SharedMessage } from '../room/wire';
import { h } from './dom';
import { createPane } from './pane';

export interface GuestPageOptions {
  /** Called when the conversation has ended: its key must be forgotten. */
  onEnded(lang: string): void;
  readonly Socket?: RoomSocketCtor;
}

/** A guest phone in two-phone mode: the family's half on the whole screen, read-only for now. */
export function mountGuestPage(root: HTMLElement, link: RoomLink, options: GuestPageOptions): void {
  let { code, ui } = language(link.lang);
  let status: GuestStatus = 'connecting';
  const labels = new Map<string, string>();
  let expected = 0;
  let received: SharedMessage[] = [];

  const room = new RoomGuest(link, { onStatus: (next) => setStatus(next), onMessage: (message) => show(message) }, options.Socket);
  const pane = createPane(
    'b',
    { onRetry: (id) => room.retry(id), onSend: () => undefined, onReply: () => undefined, onOpenSettings: () => undefined },
    { label: (key) => labels.get(key) ?? '' },
  );
  const { bar, size, notice } = createBar(root);
  pane.setPosition('reading');
  root.classList.add('table');
  root.dataset.page = 'guest';
  root.replaceChildren(bar, pane.root);
  speak(link.lang, 'en');
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') room.wake();
  });
  void room.start();

  function speak(lang: string, other: string): void {
    ({ code, ui } = language(lang));
    document.documentElement.lang = code;
    pane.configure(lang, other);
    size.textContent = ui.room.textSize;
    setNotice();
  }

  function setNotice(): void {
    const text = noticeFor(status, ui);
    notice.textContent = text ?? '';
    notice.hidden = !text;
  }

  function setStatus(next: GuestStatus): void {
    status = next;
    root.dataset.status = next;
    setNotice();
    if (next === 'live') return;
    pane.setListen(null); // nobody can promise that the microphone is on, or off
    pane.renderLive([]);
    if (next !== 'ended') return;
    pane.render([], new Map());
    options.onEnded(code);
  }

  function show(message: HostMessage): void {
    if (message.type === 'view') {
      received = [];
      expected = message.count;
      speak(message.lang, message.other);
      pane.setListen(message.listen);
      pane.renderLive(message.live);
      if (expected === 0) pane.render([], new Map());
    } else if (message.type === 'messages') {
      message.messages.forEach(learnLabel);
      received = [...received, ...message.messages];
      if (received.length >= expected) pane.render(received, new Map());
    } else if (message.type === 'message') {
      learnLabel(message.message);
      pane.update(message.message, message.stream);
    } else if (message.type === 'live') {
      pane.renderLive(message.entries);
    } else if (message.type === 'listen') {
      pane.setListen(message.text);
    }
  }

  function learnLabel({ speaker, label }: SharedMessage): void {
    if (speaker && label) labels.set(speaker, label);
  }
}

/** One sentence for a damaged link or a room that has ended; the family must never land on the owner's setup page. */
export function mountGuestNotice(root: HTMLElement, status: 'lost' | 'ended', langCode: string): void {
  const { code, ui } = language(langCode);
  document.documentElement.lang = code;
  root.classList.add('table');
  Object.assign(root.dataset, { page: 'guest', status });
  root.replaceChildren(h('p', { class: 'guest__notice', role: 'status' }, noticeFor(status, ui)));
}

function createBar(root: HTMLElement) {
  const size = h('button', { type: 'button', class: 'guest__size' });
  const notice = h('p', { class: 'guest__notice', role: 'status' });
  let step = 0;
  size.addEventListener('click', () => {
    step = (step + 1) % TEXT_SCALES.length;
    root.dataset.scale = String(TEXT_SCALES[step]);
  });
  return { bar: h('div', { class: 'guest__bar' }, notice, size), size, notice };
}

function noticeFor(status: GuestStatus, ui: ReturnType<typeof language>['ui']): string | null {
  if (status === 'live') return null;
  if (status === 'connecting') return ui.connecting;
  if (status === 'reconnecting') return ui.reconnecting;
  return { waiting: ui.room.waiting, lost: ui.room.lost, ended: ui.room.over }[status];
}
