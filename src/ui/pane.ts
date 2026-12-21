import { language, needsKeyboardHint, type Language } from '../core/languages';
import type { Message, SideId } from '../core/types';
import { speakerColor, type LiveEntry } from '../listen/present';
import { renderBubble, type BubbleContext } from './bubble';
import { h } from './dom';

export interface PaneHandlers {
  onSend(side: SideId, text: string): void;
  onReply(side: SideId): void;
  onRetry(id: string): void;
  onOpenSettings(): void;
}

export interface Pane {
  readonly root: HTMLElement;
  configure(langCode: string, otherCode: string): void;
  /** Bottom = this side is writing (composer). Top = the other side is writing (reply button). Reading = neither. */
  setPosition(position: 'top' | 'bottom' | 'reading'): void;
  render(messages: readonly Message[], streaming: ReadonlyMap<string, string>): void;
  update(message: Message, streaming?: string): void;
  /** Captions still being spoken, in a fixed area under the log so nothing in the log jumps. */
  renderLive(entries: readonly LiveEntry[]): void;
  /** Listening status shown in the header; null hides it. */
  setListen(text: string | null): void;
  focus(): void;
}

const MAX_LENGTH = 2_000;
const STICKY_PX = 96; // follow new messages only if the reader was already near the end
const COMPOSER_MAX_PX = 128;

export function createPane(side: SideId, handlers: PaneHandlers, speakers?: BubbleContext['speakers']): Pane {
  let lang = language('en');
  let otherCode = 'en';
  const items = new Map<string, HTMLLIElement>();
  const langLabel = h('span', { class: 'pane__lang' });
  const listen = h('span', { class: 'pane__listen', hidden: true });
  const header = h('header', { class: 'pane__header' }, langLabel, listen);
  // Not aria-live: streaming rebuilds bubbles many times. Settled messages are announced once via `status`.
  const log = h('ol', { class: 'pane__log' });
  const liveArea = h('ul', { class: 'pane__live' });
  const status = h('p', { class: 'sr-only', role: 'status' });
  const composer = createComposer((text) => handlers.onSend(side, text));
  const reply = createReplyButton(() => handlers.onReply(side));
  const root = h(
    'section',
    { class: 'pane', 'data-side': side, tabindex: '-1' },
    header,
    log,
    liveArea,
    composer.form,
    reply.root,
    status,
  );
  const follow = followLog(log);

  const context = (streaming?: string): BubbleContext => ({
    side,
    lang,
    otherCode,
    streaming,
    onRetry: handlers.onRetry,
    onOpenSettings: handlers.onOpenSettings,
    speakers,
  });

  return {
    root,
    configure(langCode, other) {
      lang = language(langCode);
      otherCode = other;
      root.lang = lang.code;
      root.setAttribute('aria-label', lang.endonym);
      langLabel.textContent = lang.endonym;
      composer.configure(lang);
      reply.configure(lang);
    },
    setPosition(position) {
      root.dataset.position = position;
      composer.form.hidden = position !== 'bottom';
      reply.root.hidden = position !== 'top';
    },
    render(messages, streaming) {
      // A full redraw (load, rename, settings) must not replay every bubble's entry animation.
      log.dataset.redraw = '';
      requestAnimationFrame(() => delete log.dataset.redraw);
      items.clear();
      log.replaceChildren(
        ...messages.map((m) => {
          const li = renderBubble(h('li'), m, context(streaming.get(m.id)));
          items.set(m.id, li);
          return li;
        }),
      );
      follow.scrollToEnd();
    },
    update(message, streaming) {
      const existing = items.get(message.id);
      const announce = shouldAnnounce(existing?.dataset.status, message, side);
      const li = renderBubble(existing ?? h('li'), message, context(streaming));
      if (!existing) {
        items.set(message.id, li);
        log.append(li);
      }
      if (follow.following() || !existing) follow.scrollToEnd();
      if (announce) status.textContent = announcement(li);
    },
    renderLive(entries) {
      liveArea.replaceChildren(...entries.map((entry) => liveBubble(entry, lang.code)));
    },
    setListen(text) {
      listen.textContent = text ?? '';
      listen.hidden = !text;
    },
    focus() {
      root.focus({ preventScroll: true });
    },
  };
}

function liveBubble(entry: LiveEntry, lang: string): HTMLLIElement {
  return h(
    'li',
    { class: `bubble bubble--live bubble--${entry.own ? 'own' : 'other'}`, 'data-key': entry.key },
    liveChip(entry),
    ...liveContent(entry, lang),
  );
}

/** The same coloured chip as settled bubbles, without the rename hit area (captions are transient). */
function liveChip(entry: LiveEntry): HTMLElement | null {
  if (!entry.label) return null;
  const color = entry.speaker ? ` bubble__speaker--c${speakerColor(entry.speaker)}` : '';
  return h('span', { class: `bubble__speaker${color}` }, entry.label);
}

/** The reader's half gets the translation large, with the source small under it; own speech stays as said. */
function liveContent(entry: LiveEntry, lang: string): HTMLElement[] {
  if (entry.own || !entry.draft) {
    return [h('p', { class: 'bubble__text bubble__text--live', lang: entry.lang }, entry.text)];
  }
  return [
    h('p', { class: 'bubble__text bubble__text--live', lang }, entry.draft),
    h('p', { class: 'bubble__original', lang: entry.lang }, entry.text),
  ];
}

/** Keeps a log pinned to its newest message unless the reader scrolled up. */
function followLog(log: HTMLElement) {
  let stick = true;
  const scrollToEnd = () => {
    log.scrollTop = log.scrollHeight;
    stick = true;
  };
  const nearEnd = () => log.scrollHeight - log.scrollTop - log.clientHeight < STICKY_PX;
  log.addEventListener('scroll', () => (stick = nearEnd()), { passive: true });
  // The keyboard opening or the halves swapping shrinks the log; keep the newest message in view.
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => stick && scrollToEnd()).observe(log);
  return { scrollToEnd, following: () => stick };
}

/** A message is read out once, when it settles: to the reader of its translation, and to both sides if it failed. */
const shouldAnnounce = (previous: string | undefined, m: Message, side: SideId) =>
  previous === 'pending' && m.status !== 'pending' && (m.from !== side || m.status === 'error');

const announcement = (li: HTMLElement) =>
  (li.querySelector('.bubble__status') ?? li.querySelector('.bubble__text'))?.textContent ?? '';

// shortcut: iOS before Safari 26 and Firefox lack `field-sizing`; grow the box from JS there. Drop when they catch up.
const needsAutoGrow = () => !(typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content'));

function createComposer(onSend: (text: string) => void) {
  const textarea = h('textarea', { name: 'message', rows: '1', maxlength: String(MAX_LENGTH), enterkeyhint: 'send' });
  const send = h('button', { type: 'submit', class: 'composer__send' });
  const hint = h('p', { class: 'composer__hint', role: 'status' }); // shown/hidden by configure()
  const form = h('form', { class: 'composer' }, textarea, send, hint);
  let code = 'en';

  const autoGrow = needsAutoGrow();
  const onInput = () => {
    hint.hidden = !needsKeyboardHint(code, textarea.value);
    if (autoGrow) fitHeight(textarea);
  };
  const submit = () => {
    const text = textarea.value.trim();
    if (!text) return;
    textarea.value = '';
    onInput();
    onSend(text);
  };

  const sendWhenComposed = afterComposition(textarea, submit);
  textarea.addEventListener('keydown', (e) => {
    if (!isSendKey(e)) return;
    e.preventDefault();
    submit();
  });
  textarea.addEventListener('input', onInput);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    sendWhenComposed();
  });

  return {
    form,
    configure(l: Language) {
      code = l.code;
      textarea.lang = l.code;
      textarea.placeholder = l.ui.placeholder;
      textarea.setAttribute('aria-label', l.ui.placeholder);
      send.textContent = l.ui.send;
      hint.textContent = l.keyboardHint?.text ?? '';
      onInput();
    },
  };
}

// A Hangul syllable is still being composed while isComposing / keyCode 229: sending now would drop it.
const isSendKey = (e: KeyboardEvent) => e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229;

/** Returns a send function that waits for an open IME composition to commit its last syllable. */
function afterComposition(textarea: HTMLTextAreaElement, submit: () => void): () => void {
  let composing = false;
  let sendPending = false;
  textarea.addEventListener('compositionstart', () => (composing = true));
  textarea.addEventListener('compositionend', () => {
    composing = false;
    if (sendPending) submit();
    sendPending = false;
  });
  return () => {
    if (composing) sendPending = true;
    else submit();
  };
}

function fitHeight(textarea: HTMLTextAreaElement): void {
  textarea.style.height = 'auto';
  textarea.style.height = `${Math.min(textarea.scrollHeight, COMPOSER_MAX_PX)}px`;
}

function createReplyButton(onReply: () => void) {
  const label = h('span', { class: 'reply__label' });
  const hint = h('small', { class: 'reply__hint' });
  const button = h('button', { type: 'button', class: 'reply__button' }, label, hint);
  button.addEventListener('click', onReply);
  return {
    root: h('div', { class: 'reply' }, button), // shown/hidden by setPosition()
    configure(l: Language) {
      label.textContent = l.ui.reply;
      hint.textContent = l.ui.turnPhone;
    },
  };
}
