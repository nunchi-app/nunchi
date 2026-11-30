import { h } from './dom';

export interface Toast {
  readonly root: HTMLElement;
  show(message: string): void;
}

const HIDE_MS = 5_000;

/** A short message at the bottom of a pane; announced once and hidden after five seconds. */
export function createToast(): Toast {
  const root = h('p', { class: 'toast', role: 'status', 'aria-live': 'polite', hidden: true });
  let timer: ReturnType<typeof setTimeout> | undefined;

  return {
    root,
    show(message) {
      clearTimeout(timer);
      root.textContent = message;
      root.hidden = false;
      timer = setTimeout(() => {
        root.hidden = true;
        root.textContent = '';
      }, HIDE_MS);
    },
  };
}
