import type { ListenState } from '../listen/types';
import { h, micIcon, slidersIcon } from './dom';

export interface Seam {
  readonly root: HTMLElement;
  setListen(state: ListenState): void;
}

/** The table runner between the halves: Listen on the left, brand in the middle, Settings on the right. */
export function createSeam(handlers: { onListen(): void; onSettings(): void }): Seam {
  const listen = h(
    'button',
    { type: 'button', class: 'seam__listen', 'aria-label': 'Listen', title: 'Listen', 'aria-pressed': 'false' },
    micIcon(),
  );
  const settings = h('button', { type: 'button', class: 'seam__settings', 'aria-label': 'Settings', title: 'Settings' }, slidersIcon());
  listen.addEventListener('click', handlers.onListen);
  settings.addEventListener('click', handlers.onSettings);
  const brand = h('span', { class: 'seam__brand' }, 'nunchi', h('span', { lang: 'ko' }, '눈치'));
  return {
    root: h('div', { class: 'seam' }, listen, brand, settings),
    setListen(state) {
      listen.dataset.state = state;
      listen.setAttribute('aria-pressed', String(state !== 'off' && state !== 'failed'));
    },
  };
}
