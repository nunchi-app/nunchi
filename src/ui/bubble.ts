import type { Language } from '../core/languages';
import { OWNER_FIXABLE, type ErrorKind, type Message, type SideId } from '../core/types';
import { h } from './dom';

export interface BubbleContext {
  side: SideId; // the pane this bubble is drawn in
  lang: Language; // that pane's language
  otherCode: string; // the other pane's language code
  streaming?: string; // display text while the translation is arriving
  onRetry(id: string): void;
  onOpenSettings(): void;
}

/** Fills an existing <li> in place, so updates while streaming never replay the entry animation. */
export function renderBubble(li: HTMLLIElement, message: Message, ctx: BubbleContext): HTMLLIElement {
  const own = message.from === ctx.side;
  li.className = `bubble bubble--${own ? 'own' : 'other'}`;
  li.dataset.id = message.id;
  li.dataset.status = message.status;
  li.replaceChildren(...content(message, ctx, own));
  return li;
}

function content(m: Message, ctx: BubbleContext, own: boolean): Node[] {
  const original = h('p', { class: 'bubble__text', lang: own ? ctx.lang.code : ctx.otherCode }, m.text);
  if (m.status === 'error') return [...(own ? [original] : []), ...errorContent(m.error ?? 'server', m, ctx, own)];
  if (own) return [original];
  if (m.status === 'pending') return [pendingText(ctx)];
  return [
    h('p', { class: 'bubble__text', lang: ctx.lang.code }, m.translation),
    h('p', { class: 'bubble__original', lang: ctx.otherCode }, m.text),
  ];
}

function pendingText(ctx: BubbleContext): HTMLElement {
  return ctx.streaming
    ? h('p', { class: 'bubble__text', lang: ctx.lang.code }, ctx.streaming)
    : h('p', { class: 'bubble__text bubble__text--waiting' }, ctx.lang.ui.translating);
}

// The owner (side A) sees the cause and can fix it; the guest only sees a neutral line.
function errorContent(kind: ErrorKind, m: Message, ctx: BubbleContext, own: boolean): Node[] {
  const ui = ctx.lang.ui;
  const isOwner = ctx.side === 'a';
  const fixable = OWNER_FIXABLE.has(kind);
  const cause = isOwner ? ui.errors[kind] : fixable ? ui.pleaseWait : '';
  const status = [own ? ui.notDelivered : ui.couldNotTranslate, cause].filter(Boolean).join(' · ');
  const actions = [
    (isOwner || !fixable) && action(ui.retry, () => ctx.onRetry(m.id)),
    isOwner && fixable && action(ui.settings, ctx.onOpenSettings),
  ].filter((a): a is HTMLButtonElement => Boolean(a));
  const nodes: (HTMLElement | null)[] = [
    h('p', { class: 'bubble__status' }, status),
    isOwner && m.detail ? h('p', { class: 'bubble__detail' }, m.detail) : null,
    actions.length ? h('div', { class: 'bubble__actions' }, ...actions) : null,
  ];
  return nodes.filter((n): n is HTMLElement => n !== null);
}

function action(label: string, onClick: () => void): HTMLButtonElement {
  const button = h('button', { type: 'button', class: 'bubble__action' }, label);
  button.addEventListener('click', onClick);
  return button;
}
