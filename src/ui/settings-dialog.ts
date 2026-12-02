import { LANGUAGES, language, type UiStrings } from '../core/languages';
import { DEFAULT_SETTINGS, validateBaseUrl, type SettingsError } from '../core/storage';
import { TEXT_SCALES, type Settings, type TextScale } from '../core/types';
import { h, setAttrs } from './dom';
import { createListeningFields } from './listening-fields';

export interface RememberedVoice {
  readonly key: string;
  readonly name: string;
}

export interface SettingsHandlers {
  /**
   * null = saved; 'cancelled' = the user backed out of a confirm; otherwise the error to show.
   * `keyReentered`: the key field was typed into since the dialog opened or the host changed.
   */
  onSave(next: Settings, keyReentered: boolean): SettingsError | 'cancelled' | null;
  onClear(): void;
  onForgetVoice(key: string): void;
  rememberedVoices(): readonly RememberedVoice[];
}

export interface SettingsDialog {
  readonly root: HTMLDialogElement;
  /** `prefill` shows proposed values (a pairing link) without saving them; Save decides. */
  open(settings: Settings, notice?: string, prefill?: Partial<Settings>): void;
}

const KEY_URL = 'https://platform.deepseek.com/api_keys';
const SCENE_PLACEHOLDER =
  "Dinner with my partner's parents. I'm their daughter's partner, so be warm and respectful.\nNames: Necmi = 네즈미";
const TERMS_PLACEHOLDER = 'Yebin = 예빈\n냄새 = smell';
const TERMS_HELP =
  'Names and words people say, one per line. Use = for the same name in another script or a fixed translation (Yebin = 예빈). Sent to the speech engine and the translator.';

export function createSettingsDialog(handlers: SettingsHandlers): SettingsDialog {
  const remembered = createRememberedVoices(handlers);
  const f = createFields(remembered.root);
  let saved: Settings = DEFAULT_SETTINGS;
  let keyReentered = false;
  const title = h('h2', { class: 'settings__title', tabindex: '-1' }, 'Settings');
  const notice = h('p', { class: 'settings__notice' });
  const error = h('p', { class: 'settings__error', role: 'alert' });
  const clear = h('button', { type: 'button', class: 'settings__clear' }, 'Clear conversation');
  const cancel = h('button', { type: 'button', class: 'settings__cancel' }, 'Cancel');
  const save = h('button', { type: 'submit', class: 'settings__save' }, 'Save');
  const form = h(
    'form',
    { class: 'settings' },
    title,
    notice,
    ...f.layout,
    error,
    h('div', { class: 'settings__actions' }, clear, cancel, save),
  );
  const dialog = h('dialog', { class: 'settings-dialog', 'aria-label': 'Settings' }, form);

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const result = handlers.onSave(f.read(saved), keyReentered);
    if (result === null) dialog.close();
    else if (result !== 'cancelled') showError(result);
  });
  cancel.addEventListener('click', () => dialog.close());
  f.inputs.apiKey.addEventListener('input', () => (keyReentered = true));
  f.inputs.baseUrl.addEventListener('input', () => {
    if (!clearKeyOnHostChange(f.inputs, saved)) return;
    error.textContent = 'Enter the API key for the new provider.';
  });
  clear.addEventListener('click', () => {
    if (!window.confirm('Clear the whole conversation on this device?')) return;
    handlers.onClear();
    dialog.close();
  });

  const showError = (err: SettingsError) => showFieldError(err, f, error);

  return {
    root: dialog,
    open(settings, message, prefill = {}) {
      saved = settings;
      keyReentered = false;
      f.fill({ ...settings, ...prefill });
      remembered.render(language(settings.langA).ui);
      chooseInitialFocus(settings, f.inputs.apiKey, title);
      error.textContent = '';
      notice.textContent = message ?? '';
      notice.hidden = !message;
      if (!dialog.open) dialog.showModal();
    },
  };
}

/** The remembered voices under Listening, rebuilt from the app on every open. */
function createRememberedVoices(handlers: SettingsHandlers) {
  const title = h('p', { class: 'settings__label' });
  const list = h('ul', { class: 'settings__voices' });
  const root = h('div', { class: 'settings__remembered', hidden: true }, title, list);

  return {
    root,
    render(ui: UiStrings) {
      const voices = handlers.rememberedVoices();
      root.hidden = voices.length === 0;
      title.textContent = ui.rememberedVoices;
      list.replaceChildren(
        ...voices.map((voice) => {
          const forget = h('button', { type: 'button', class: 'settings__voice-forget' }, ui.forgetVoice);
          forget.addEventListener('click', () => handlers.onForgetVoice(voice.key));
          return h('li', { class: 'settings__voice' }, h('span', {}, voice.name), forget);
        }),
      );
    },
  };
}

function createFields(remembered: HTMLElement) {
  const apiKey = h('input', { name: 'apiKey', type: 'password', autocomplete: 'off', spellcheck: 'false' });
  const langA = languageSelect('langA');
  const langB = languageSelect('langB');
  const scene = h('textarea', { name: 'scene', rows: '3', maxlength: '1000', placeholder: SCENE_PLACEHOLDER });
  const terms = h('textarea', { name: 'terms', rows: '3', maxlength: '1000', placeholder: TERMS_PLACEHOLDER });
  const flipTop = h('input', { name: 'flipTop', type: 'checkbox' });
  const textScale = h(
    'select',
    { name: 'textScale' },
    ...TEXT_SCALES.map((s) => h('option', { value: String(s) }, `${s * 100}%`)),
  );
  const baseUrl = h('input', { name: 'baseUrl', type: 'text', inputmode: 'url', spellcheck: 'false', autocomplete: 'off' });
  const model = h('input', { name: 'model', type: 'text', spellcheck: 'false', autocomplete: 'off' });
  const listening = createListeningFields(remembered);
  const advanced = h(
    'details',
    { class: 'settings__advanced' },
    h('summary', {}, 'Advanced'),
    field('Base URL', baseUrl, 'Any OpenAI-compatible API. Include the version path if it has one, e.g. https://api.openai.com/v1'),
    field('Model', model, 'Use a fast, non-thinking chat model.'),
  );
  const keyHelp = h(
    'span',
    {},
    h('a', { href: KEY_URL, target: '_blank', rel: 'noopener noreferrer' }, 'Get a DeepSeek key'),
    '. It stays on this device and is sent only to the base URL under Advanced.',
  );

  return {
    inputs: { apiKey, baseUrl, langB, ...listening.inputs },
    advanced,
    layout: [
      field('API key', apiKey, keyHelp),
      h('div', { class: 'settings__row' }, field('Your language', langA), field('Their language', langB)),
      h('p', { class: 'settings__help' }, 'You read your language and can type in any language.'),
      field('Scene', scene, 'Who is talking to whom. Add name spellings so they stay consistent.'),
      field('Words and names', terms, TERMS_HELP),
      h('label', { class: 'settings__check' }, flipTop, 'Rotate the top half (sitting across the table)'),
      field('Text size', textScale),
      listening.root,
      advanced,
    ],
    fill(s: Settings) {
      apiKey.value = s.apiKey;
      langA.value = s.langA;
      langB.value = s.langB;
      scene.value = s.scene;
      terms.value = s.terms;
      flipTop.checked = s.flipTop;
      textScale.value = String(s.textScale);
      baseUrl.value = s.baseUrl;
      model.value = s.model;
      listening.fill(s);
    },
    /** Fields this form does not show are carried over from `saved` unchanged. */
    read(saved: Settings): Settings {
      return {
        ...saved,
        ...listening.read(),
        apiKey: apiKey.value.trim(),
        baseUrl: baseUrl.value.trim(),
        model: model.value.trim() || DEFAULT_SETTINGS.model,
        langA: langA.value,
        langB: langB.value,
        scene: scene.value.trim(),
        terms: terms.value.trim(),
        flipTop: flipTop.checked,
        textScale: Number(textScale.value) as TextScale,
      };
    },
  };
}

type Fields = ReturnType<typeof createFields>;

function showFieldError(err: SettingsError, f: Fields, errorEl: HTMLElement): void {
  errorEl.textContent = err.message;
  if (err.field === 'baseUrl') f.advanced.open = true;
  if (err.field === 'apiKey') f.inputs.apiKey.value = ''; // a paste must replace a rejected key, never append to it
  f.inputs[err.field as keyof Fields['inputs']]?.focus();
}

/** Focus a text field only when the key is missing: otherwise the phone keyboard would cover the dialog. */
function chooseInitialFocus(settings: Settings, apiKey: HTMLElement, title: HTMLElement): void {
  setAttrs(apiKey, { autofocus: !settings.apiKey });
  setAttrs(title, { autofocus: Boolean(settings.apiKey) });
}

/** The saved key belongs to the saved host: a new host empties the field instead of carrying the key over. */
function clearKeyOnHostChange(inputs: { apiKey: HTMLInputElement; baseUrl: HTMLInputElement }, saved: Settings): boolean {
  const movedHost = originOf(inputs.baseUrl.value) !== originOf(saved.baseUrl);
  if (!movedHost || !saved.apiKey || inputs.apiKey.value !== saved.apiKey) return false;
  inputs.apiKey.value = '';
  return true;
}

const originOf = (url: string) => {
  const valid = validateBaseUrl(url);
  return valid ? new URL(valid).origin : url.trim();
};

function languageSelect(name: string): HTMLSelectElement {
  return h('select', { name }, ...LANGUAGES.map((l) => h('option', { value: l.code }, l.endonym)));
}

function field(label: string, control: HTMLElement, help?: string | Node): HTMLElement {
  return h(
    'label',
    { class: 'settings__field' },
    h('span', { class: 'settings__label' }, label),
    control,
    help ? h('span', { class: 'settings__help' }, help) : null,
  );
}
