import type { Language } from '../core/languages';
import { OWNER_FIXABLE, type ErrorKind, type Message, type SideId } from '../core/types';
import { speakerColor } from '../listen/present';
import { h } from './dom';

export interface BubbleContext {
  side: SideId; // the pane this bubble is drawn in
  lang: Language; // that pane's language
  otherCode: string; // the other pane's language code
  streaming?: string; // display text while the translation is arriving
  onRetry(id: string): void;
  onOpenSettings(): void;
  /** Present on both halves: chips name who spoke; renaming them is the owner's alone. */
  speakers?: { label(key: string): string; onRename?: (key: string) => void };
}

/** Fills an existing <li> in place, so updates while streaming never replay the entry animation. */
export function renderBubble(li: HTMLLIElement, message: Message, ctx: BubbleContext): HTMLLIElement {
  const own = message.from === ctx.side;
  li.className = `bubble bubble--${own ? 'own' : 'other'}`;
  li.dataset.id = message.id;
  li.dataset.status = message.status;
  li.replaceChildren(...speakerChip(message, ctx), ...content(message, ctx, own));
  return li;
}

function speakerChip(m: Message, ctx: BubbleContext): HTMLElement[] {
  const speakers = ctx.speakers;
  if (!m.speaker || !speakers) return [];
  const key = m.speaker;
  const className = `bubble__speaker bubble__speaker--c${speakerColor(key)}`;
  const onRename = speakers.onRename;
  if (!onRename) return [h('span', { class: className }, speakers.label(key))];
  const chip = h('button', { type: 'button', class: className }, speakers.label(key));
  chip.addEventListener('click', () => onRename(key));
  return [chip];
}

function content(m: Message, ctx: BubbleContext, own: boolean): Node[] {
  const spoken = m.lang ?? (own ? ctx.lang.code : ctx.otherCode);
  const original = h('p', { class: 'bubble__text', lang: spoken }, m.text);
  if (m.status === 'error') return [...(own ? [original] : []), ...errorContent(m.error ?? 'server', m, ctx, own)];
  if (own) return [original];
  if (m.status === 'pending') return [pendingText(ctx)];
  return [
    h('p', { class: 'bubble__text', lang: ctx.lang.code }, m.translation),
    h('p', { class: 'bubble__original', lang: m.lang ?? ctx.otherCode }, m.text),
  ];
}

function pendingText(ctx: BubbleContext): HTMLElement {
  return ctx.streaming
    ? h('p', { class: 'bubble__text', lang: ctx.lang.code }, ctx.streaming)
    : h('p', { class: 'bubble__text bubble__text--waiting' }, ctx.lang.ui.translating);
}

// The owner (side A) sees the cause and can fix it; the guest only sees a neutral line.
function errorContent(kind: ErrorKind, m: Message, ctx: BubbleContext, own: boolean): Node[] {
  const detail = ctx.side === 'a' && m.detail ? [h('p', { class: 'bubble__detail' }, m.detail)] : [];
  return [h('p', { class: 'bubble__status' }, errorStatus(kind, ctx, own)), ...detail, ...errorActions(kind, m.id, ctx)];
}

function errorStatus(kind: ErrorKind, ctx: BubbleContext, own: boolean): string {
  const ui = ctx.lang.ui;
  const cause = ctx.side === 'a' ? ui.errors[kind] : OWNER_FIXABLE.has(kind) ? ui.pleaseWait : '';
  return [own ? ui.notDelivered : ui.couldNotTranslate, cause].filter(Boolean).join(' · ');
}

function errorActions(kind: ErrorKind, id: string, ctx: BubbleContext): HTMLElement[] {
  const isOwner = ctx.side === 'a';
  const fixable = OWNER_FIXABLE.has(kind);
  const actions: HTMLButtonElement[] = [];
  if (isOwner || !fixable) actions.push(action(ctx.lang.ui.retry, () => ctx.onRetry(id)));
  if (isOwner && fixable) actions.push(action(ctx.lang.ui.settings, ctx.onOpenSettings));
  return actions.length ? [h('div', { class: 'bubble__actions' }, ...actions)] : [];
}

function action(label: string, onClick: () => void): HTMLButtonElement {
  const button = h('button', { type: 'button', class: 'bubble__action' }, label);
  button.addEventListener('click', onClick);
  return button;
}
