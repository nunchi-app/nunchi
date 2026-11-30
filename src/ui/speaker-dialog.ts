import type { UiStrings } from '../core/languages';
import { h, setAttrs } from './dom';

export interface SpeakerDialogHandlers {
  /** `remember` is the checkbox state; the caller decides what it means for this speaker. */
  onSave(name: string, remember: boolean): void;
  onForget(): void;
}

export interface SpeakerDialogOptions {
  name: string;
  remembered: boolean;
  canRemember: boolean;
  ui: UiStrings;
}

export interface SpeakerDialog {
  readonly root: HTMLDialogElement;
  open(options: SpeakerDialogOptions): void;
}

/** Keeps an optional control in the form only while it applies. */
function place(before: HTMLElement, control: HTMLElement, show: boolean): void {
  if (show) before.before(control);
  else control.remove();
}

export function createSpeakerDialog(handlers: SpeakerDialogHandlers): SpeakerDialog {
  const title = h('h2', { class: 'settings__title', tabindex: '-1' });
  const nameLabel = h('span', { class: 'settings__label' });
  const name = h('input', {
    name: 'name',
    type: 'text',
    maxlength: '24',
    autocomplete: 'off',
    spellcheck: 'false',
  });
  const nameField = h('label', { class: 'settings__field' }, nameLabel, name);
  const remember = h('input', { name: 'remember', type: 'checkbox' });
  const rememberText = h('span', {});
  const rememberRow = h('label', { class: 'settings__check' }, remember, rememberText);
  const rememberHelp = h('p', { class: 'settings__help' });
  const rememberGroup = h('div', { class: 'speaker-dialog__remember' }, rememberRow, rememberHelp);
  const rememberedHelp = h('p', { class: 'settings__help' });
  const forget = h('button', { type: 'button', class: 'speaker-dialog__forget' });
  const rememberedGroup = h('div', { class: 'speaker-dialog__remembered' }, rememberedHelp, forget);
  const cancel = h('button', { type: 'button', class: 'settings__cancel' }, 'Cancel');
  const save = h('button', { type: 'submit', class: 'settings__save' }, 'Save');
  const actions = h('div', { class: 'settings__actions' }, cancel, save);
  const form = h('form', { class: 'settings speaker-dialog__form' }, title, nameField, actions);
  const dialog = h('dialog', { class: 'settings-dialog speaker-dialog' }, form);

  let remembered = false;
  let canRemember = false;
  const syncRequired = () => {
    name.required = remembered || (canRemember && remember.checked);
  };

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const value = name.value.trim();
    if (name.required && !value) return;
    handlers.onSave(value, remember.checked);
    dialog.close();
  });
  cancel.addEventListener('click', () => dialog.close());
  forget.addEventListener('click', () => {
    handlers.onForget();
    dialog.close();
  });
  remember.addEventListener('change', syncRequired);
  dialog.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    dialog.close();
  });
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    dialog.close();
  });

  return {
    root: dialog,
    open(options) {
      const ui = options.ui;
      remembered = options.remembered;
      canRemember = options.canRemember;
      title.textContent = ui.speakerTitle;
      setAttrs(dialog, { 'aria-label': ui.speakerTitle });
      nameLabel.textContent = ui.renameSpeaker;
      name.value = options.name;
      remember.checked = false;
      rememberText.textContent = ui.rememberVoice;
      rememberHelp.textContent = ui.rememberHelp;
      rememberedHelp.textContent = ui.rememberedHelp;
      forget.textContent = ui.forgetVoice;
      syncRequired();

      // Only the controls that apply are in the DOM, so the dialog reads cleanly in every case.
      place(actions, rememberGroup, options.canRemember);
      place(actions, rememberedGroup, options.remembered);

      setAttrs(name, { autofocus: !options.name });
      setAttrs(title, { autofocus: Boolean(options.name) });
      if (!dialog.open) dialog.showModal();
      (options.name ? title : name).focus();
    },
  };
}
