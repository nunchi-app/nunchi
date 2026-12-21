// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { language } from '../core/languages';
import type { Message } from '../core/types';
import { FakeRelay } from '../room/fake-relay';
import { RoomHost } from '../room/host';
import { parseRoomLink } from '../room/link';
import { mountGuestNotice, mountGuestPage } from './guest-page';
import { createPane } from './pane';

const ko = language('ko').ui;
const nothing = () => undefined;
const message = (id: string, over: Partial<Message> = {}): Message => ({ id, from: 'a', text: `t${id}`, translation: `tr${id}`, status: 'done', ...over });

let relay: FakeRelay;
let host: RoomHost;
let root: HTMLElement;
const retried = vi.fn();
let onEnded = vi.fn();
const label = (key: string) => (key === 'S1:2' ? '어머님' : `화자 ${key}`);
const until = (check: () => void) => vi.waitFor(check, { timeout: 3_000, interval: 5 });
const notice = () => root.querySelector<HTMLElement>('.guest__notice')!;
const bubbles = (el: Element) => [...el.querySelectorAll('.pane__log .bubble')].map((b) => b.outerHTML);

beforeEach(async () => {
  vi.clearAllMocks();
  onEnded = vi.fn(); // a page from an earlier test may still hear that its room ended
  relay = new FakeRelay();
  host = new RoomHost({
    relay: () => ({ url: 'wss://mac.example', token: 'tok' }),
    guestLang: () => 'ko',
    label,
    load: () => null,
    save: nothing,
    onStatus: nothing,
    onJoin: nothing,
    onRetry: retried,
    page: 'https://nunchi.example/',
    Socket: relay.Socket,
  });
  host.half.configure('ko', 'en');
  host.open();
  await until(() => expect(host.status.state).toBe('open'));
  document.body.replaceChildren((root = document.createElement('main')));
  mountGuestPage(root, parseRoomLink(new URL(host.status.link!).hash)!, { onEnded, Socket: relay.Socket });
});
afterEach(() => host.end());

const live = () => until(() => expect(root.dataset.status).toBe('live'));

describe('guest page', () => {
  it('speaks the guest’s language before it is connected, and has nothing to type into', () => {
    expect(notice().textContent).toBe(ko.connecting);
    expect(document.documentElement.lang).toBe('ko');
    expect(root.querySelector('.guest__size')!.textContent).toBe(ko.room.textSize);
    expect(root.querySelector<HTMLElement>('.composer')!.hidden && root.querySelector<HTMLElement>('.reply')!.hidden).toBe(true);
  });

  it('draws the same bubbles as the family’s half on the owner’s phone', async () => {
    await live();
    const here = createPane('b', { onSend: nothing, onReply: nothing, onRetry: nothing, onOpenSettings: nothing }, { label });
    here.configure('ko', 'en');
    const both = [here, host.half];
    const speaker = 'S1:2';
    both.forEach((half) => half.render([message('1'), message('2', { from: 'b', speaker, lang: 'ko' })], new Map()));
    both.forEach((half) => half.update(message('3', { status: 'pending', translation: '' }), '번역 중간'));
    both.forEach((half) => half.update(message('4', { status: 'error', error: 'server', translation: '', speaker: 'S1:1' })));
    both.forEach((half) => half.update(message('5', { status: 'error', error: 'auth', translation: '' })));
    await until(() => expect(bubbles(root)).toEqual(bubbles(here.root)));
    expect(bubbles(root).length).toBe(5);
    expect(root.textContent).toContain('어머님');
  });

  it('shows captions and the listening mark, and drops both when the owner’s phone is gone', async () => {
    await live();
    host.half.renderLive([{ key: 'k', own: true, text: '이 김치', lang: 'ko', speaker: 'S1:2', label: '어머님' }]);
    host.half.setListen('듣고 있어요');
    await until(() => expect(root.querySelector('.pane__live')!.textContent).toContain('이 김치'));
    await until(() => expect(root.querySelector<HTMLElement>('.pane__listen')!.hidden).toBe(false));
    expect(notice().hidden).toBe(true);
    host.setVisible(false);
    await until(() => expect(notice().textContent).toBe(ko.room.waiting));
    expect(root.querySelector('.pane__live')!.childElementCount).toBe(0);
    expect(root.querySelector<HTMLElement>('.pane__listen')!.hidden).toBe(true);
  });

  it('keeps the conversation on the screen while it reconnects', async () => {
    await live();
    host.half.update(message('1'));
    await until(() => expect(bubbles(root).length).toBe(1));
    relay.cut(relay.guests.get(1));
    await until(() => expect(notice().textContent).toBe(ko.reconnecting));
    expect(bubbles(root).length).toBe(1);
  });

  it('asks the owner’s phone to translate a failed message again', async () => {
    await live();
    host.half.update(message('1', { status: 'error', error: 'network', translation: '' }));
    await until(() => expect(root.querySelector('.bubble__action')).not.toBeNull());
    root.querySelector<HTMLButtonElement>('.bubble__action')!.click();
    await until(() => expect(retried).toHaveBeenCalledWith('1'));
  });

  it('follows a change of language on the owner’s phone', async () => {
    await live();
    host.half.configure('tr', 'en');
    await until(() => expect(document.documentElement.lang).toBe('tr'));
    expect(root.querySelector('.guest__size')!.textContent).toBe(language('tr').ui.room.textSize);
  });

  it('makes the text larger in two steps, then normal again', () => {
    const size = root.querySelector<HTMLButtonElement>('.guest__size')!;
    const scales = [1, 2, 3].map(() => (size.click(), root.dataset.scale));
    expect(scales).toEqual(['1.25', '1.5', '1']);
  });

  it('forgets everything at the end', async () => {
    await live();
    host.half.update(message('1'));
    await until(() => expect(bubbles(root).length).toBe(1));
    host.end();
    await until(() => expect(notice().textContent).toBe(ko.room.over));
    expect(bubbles(root).length).toBe(0);
    expect(onEnded).toHaveBeenCalledExactlyOnceWith('ko');
  });

  it('checks the connection when the page is visible again', async () => {
    await live();
    relay.cut(relay.guests.get(1));
    await until(() => expect(root.dataset.status).toBe('reconnecting'));
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(root.dataset.status).toBe('live'), { timeout: 500, interval: 5 }); // not after the 1 s wait
  });
});

describe('guest notice', () => {
  it.each([
    ['ended', 'ko', ko.room.over],
    ['lost', 'tr', language('tr').ui.room.lost],
    ['lost', 'fr', language('en').ui.room.lost],
  ] as const)('%s in %s', (status, lang, text) => {
    mountGuestNotice(root, status, lang);
    expect(root.textContent).toBe(text);
    expect(root.dataset.status).toBe(status);
  });
});
