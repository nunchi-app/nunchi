import type { ListenState } from '../listen/types';
import type { RoomStatus } from '../room/host';
import { h, micIcon, phoneIcon, setAttrs, slidersIcon } from './dom';

export interface Seam {
  readonly root: HTMLElement;
  setListen(state: ListenState): void;
  /** Shows the second-phone button, with the number of connected phones while a room is open; null hides it. */
  setRoom(label: string | null, status: RoomStatus): void;
}

/** The table runner between the halves: Listen on the left, brand in the middle, second phone and Settings on the right. */
export function createSeam(handlers: { onListen(): void; onSettings(): void; onRoom(): void }): Seam {
  const listen = h(
    'button',
    { type: 'button', class: 'seam__listen', 'aria-label': 'Listen', title: 'Listen', 'aria-pressed': 'false' },
    micIcon(),
  );
  const settings = h('button', { type: 'button', class: 'seam__settings', 'aria-label': 'Settings', title: 'Settings' }, slidersIcon());
  const count = h('span', { class: 'seam__count', 'aria-hidden': 'true', hidden: true });
  const room = h('button', { type: 'button', class: 'seam__room', hidden: true }, phoneIcon(), count);
  listen.addEventListener('click', handlers.onListen);
  room.addEventListener('click', handlers.onRoom);
  settings.addEventListener('click', handlers.onSettings);
  const brand = h('span', { class: 'seam__brand' }, 'nunchi', h('span', { lang: 'ko' }, '눈치'));
  return {
    root: h('div', { class: 'seam' }, listen, brand, room, settings),
    setListen(state) {
      listen.dataset.state = state;
      listen.setAttribute('aria-pressed', String(state !== 'off' && state !== 'failed'));
    },
    setRoom(label, { state, guests }) {
      const on = state === 'open' || state === 'retrying';
      const name = on ? `${label} · ${guests}` : label;
      setAttrs(room, { hidden: !label, 'data-state': state, 'aria-label': name ?? undefined, title: name ?? undefined });
      count.textContent = String(guests);
      count.hidden = !on;
    },
  };
}
