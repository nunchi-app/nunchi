import type { UiStrings } from '../core/languages';
import type { RoomStatus } from '../room/host';
import { qrCode } from '../room/qr';
import { h, qrImage } from './dom';

export interface RoomDialog {
  readonly root: HTMLDialogElement;
  open(): void;
  update(status: RoomStatus, ui: UiStrings): void;
}

/** The owner's sheet for two-phone mode: the code to scan, how many phones are connected, and End. */
export function createRoomDialog(handlers: { onRetry(): void; onEnd(): void }): RoomDialog {
  const title = h('h2', { class: 'settings__title', tabindex: '-1' });
  const code = h('div', { class: 'room__code' });
  const state = h('p', { class: 'room__state', role: 'status' });
  const help = h('p', { class: 'settings__help' });
  const phones = h('p', { class: 'room__phones' });
  const end = h('button', { type: 'button', class: 'settings__clear' });
  const share = h('button', { type: 'button', class: 'settings__cancel' });
  const retry = h('button', { type: 'button', class: 'settings__cancel' });
  const close = h('button', { type: 'button', class: 'settings__save' });
  const actions = h('div', { class: 'settings__actions' }, end, share, retry, close);
  const dialog = h('dialog', { class: 'settings-dialog room' }, h('div', { class: 'settings' }, title, code, state, phones, help, actions));
  let link: string | null = null;
  let ui: UiStrings | null = null;
  let guests = 0;

  const setState = (text: string | null) => {
    state.textContent = text ?? '';
    state.hidden = !text;
  };
  end.addEventListener('click', () => {
    if (guests > 0 && !window.confirm(ui?.room.endConfirm)) return;
    handlers.onEnd();
    dialog.close();
  });
  share.addEventListener('click', () => {
    if (link) void shareLink(link).then((copied) => copied && setState(ui?.room.copied ?? null));
  });
  retry.addEventListener('click', handlers.onRetry);
  close.addEventListener('click', () => dialog.close());

  return {
    root: dialog,
    open() {
      if (!dialog.open) dialog.showModal();
      title.focus();
    },
    update(status, strings) {
      ui = strings;
      guests = status.guests;
      const usable = status.state === 'open' || status.state === 'retrying';
      const next = usable ? status.link : null;
      if (next !== link) {
        link = next;
        const matrix = link && qrCode(link);
        code.replaceChildren(...(matrix ? [qrImage(matrix, ui.room.title)] : []));
      }
      title.textContent = ui.room.title;
      dialog.setAttribute('aria-label', ui.room.title);
      setState(stateText(status, ui));
      help.textContent = ui.room.help;
      phones.textContent = ui.room.phones.replace('{n}', String(guests));
      end.textContent = ui.room.end;
      share.textContent = ui.room.share;
      retry.textContent = ui.retry;
      close.textContent = ui.room.close;
      code.hidden = !link;
      for (const el of [help, phones, end, share]) el.hidden = !usable;
      retry.hidden = status.state !== 'stopped';
    },
  };
}

function stateText({ state, stop }: RoomStatus, ui: UiStrings): string | null {
  if (state === 'open') return null;
  if (state === 'retrying') return ui.reconnecting;
  if (state !== 'stopped' || !stop) return ui.connecting;
  return stop === 'auth' ? ui.listenStopped.auth : ui.room.stopped[stop];
}

/** The phone's share sheet, or the clipboard where there is none. True when the link was copied. */
async function shareLink(url: string): Promise<boolean> {
  try {
    if (navigator.share) {
      await navigator.share({ url });
      return false;
    }
    await navigator.clipboard.writeText(url);
    return true;
  } catch {
    return false; // the sheet was closed, or the browser refused: the code is still there to scan
  }
}
