// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { language } from '../core/languages';
import { createSpeakerDialog } from './speaker-dialog';

if (!HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
}

const ui = language('en').ui;

function setup() {
  const handlers = { onSave: vi.fn(), onForget: vi.fn() };
  const dialog = createSpeakerDialog(handlers);
  document.body.append(dialog.root);
  return { dialog, handlers };
}

const input = (dialog: ReturnType<typeof setup>['dialog']) =>
  dialog.root.querySelector<HTMLInputElement>('input[name="name"]')!;
const checkbox = (dialog: ReturnType<typeof setup>['dialog']) =>
  dialog.root.querySelector<HTMLInputElement>('input[name="remember"]');
const button = (dialog: ReturnType<typeof setup>['dialog'], label: string) =>
  [...dialog.root.querySelectorAll('button')].find((b) => b.textContent === label);

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('speaker dialog', () => {
  it('shows a name field and the remember controls for a session voice', () => {
    const { dialog } = setup();
    dialog.open({ name: 'Yebin', remembered: false, canRemember: true, ui });

    expect(dialog.root.open).toBe(true);
    expect(input(dialog).value).toBe('Yebin');
    expect(input(dialog).maxLength).toBe(24);
    expect(input(dialog).required).toBe(false);
    expect(input(dialog).hasAttribute('autofocus')).toBe(false);
    expect(checkbox(dialog)).not.toBeNull();
    expect(dialog.root.textContent).toContain(ui.rememberVoice);
    expect(dialog.root.textContent).toContain(ui.rememberHelp);
    expect(button(dialog, ui.forgetVoice)).toBeUndefined();
  });

  it('hides the remember checkbox when the engine has no memory', () => {
    const { dialog } = setup();
    dialog.open({ name: '', remembered: false, canRemember: false, ui });

    expect(checkbox(dialog)).toBeNull();
    expect(input(dialog).required).toBe(false);
    expect(input(dialog).hasAttribute('autofocus')).toBe(true);
  });

  it('starts with the remember checkbox clear on every open', () => {
    const { dialog } = setup();
    dialog.open({ name: '', remembered: false, canRemember: true, ui });
    checkbox(dialog)!.checked = true;

    dialog.open({ name: '', remembered: false, canRemember: true, ui });
    expect(checkbox(dialog)!.checked).toBe(false);
  });

  it('shows the remembered line and a Forget button for a remembered voice', () => {
    const { dialog } = setup();
    dialog.open({ name: 'Yebin', remembered: true, canRemember: false, ui });

    expect(dialog.root.textContent).toContain(ui.rememberedHelp);
    expect(button(dialog, ui.forgetVoice)).not.toBeUndefined();
    expect(input(dialog).required).toBe(true);
  });

  it('saves the trimmed name and the checkbox state', () => {
    const { dialog, handlers } = setup();
    dialog.open({ name: '', remembered: false, canRemember: true, ui });
    input(dialog).value = '  Yebin  ';
    checkbox(dialog)!.checked = true;
    checkbox(dialog)!.dispatchEvent(new Event('change'));

    dialog.root.querySelector('form')!.requestSubmit();

    expect(handlers.onSave).toHaveBeenCalledWith('Yebin', true);
    expect(dialog.root.open).toBe(false);
  });

  it('forgets without saving', () => {
    const { dialog, handlers } = setup();
    dialog.open({ name: 'Yebin', remembered: true, canRemember: false, ui });
    button(dialog, ui.forgetVoice)!.click();

    expect(handlers.onForget).toHaveBeenCalledTimes(1);
    expect(handlers.onSave).not.toHaveBeenCalled();
    expect(dialog.root.open).toBe(false);
  });

  it('closes on Escape and Cancel without calling a handler', () => {
    const { dialog, handlers } = setup();
    dialog.open({ name: 'Yebin', remembered: false, canRemember: true, ui });
    dialog.root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(dialog.root.open).toBe(false);
    expect(handlers.onSave).not.toHaveBeenCalled();
    expect(handlers.onForget).not.toHaveBeenCalled();

    dialog.open({ name: 'Yebin', remembered: false, canRemember: true, ui });
    dialog.root.dispatchEvent(new Event('cancel'));

    expect(dialog.root.open).toBe(false);
    expect(handlers.onSave).not.toHaveBeenCalled();
    expect(handlers.onForget).not.toHaveBeenCalled();

    dialog.open({ name: 'Yebin', remembered: false, canRemember: true, ui });
    button(dialog, 'Cancel')!.click();

    expect(dialog.root.open).toBe(false);
    expect(handlers.onSave).not.toHaveBeenCalled();
    expect(handlers.onForget).not.toHaveBeenCalled();
  });
});
