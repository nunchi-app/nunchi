import { LANGUAGES } from '../core/languages';
import { DEFAULT_SETTINGS } from '../core/storage';
import type { Settings } from '../core/types';
import { parsePairingLink } from '../listen/pairing';
import { h } from './dom';

type ListeningSettings = Pick<Settings, 'engine' | 'earsUrl' | 'earsToken' | 'sonioxKey' | 'speaks' | 'tableSize'>;

const TABLE_MIN = 2;
const TABLE_MAX = 12;
const EARS_HELP =
  'Audio goes only to your own nunchi-ears server. Transcripts stay on this device like typed messages; audio is never stored.';
const SONIOX_HELP =
  'Audio and the scene text go to Soniox servers (US, EU or Japan) while listening. You pay Soniox for usage, about 0.12 dollars per hour.';

/** The Listening part of Settings: engine, its connection fields, the owner's spoken languages and table size. */
export function createListeningFields(extra?: HTMLElement) {
  const engine = h(
    'select',
    { name: 'engine' },
    h('option', { value: 'off' }, 'Off'),
    h('option', { value: 'ears' }, 'nunchi-ears (your Mac)'),
    h('option', { value: 'soniox' }, 'Soniox (cloud)'),
  );
  const text = (name: string, attrs: Record<string, string> = {}) =>
    h('input', { name, type: 'text', autocomplete: 'off', spellcheck: 'false', ...attrs });
  const pairing = text('pairing', { inputmode: 'url', placeholder: 'Paste the link nunchi-ears printed' });
  const earsUrl = text('earsUrl', { inputmode: 'url', placeholder: 'wss://…' });
  const earsToken = text('earsToken', { type: 'password' });
  const sonioxKey = text('sonioxKey', { type: 'password' });
  const tableSize = h('input', { name: 'tableSize', type: 'number', min: String(TABLE_MIN), max: String(TABLE_MAX) });
  const speaks = LANGUAGES.map((l) => ({ code: l.code, box: h('input', { type: 'checkbox', name: 'speaks', value: l.code }), name: l.endonym }));

  const earsFields = h(
    'div',
    { class: 'settings__ears' },
    labelled('Pairing link', pairing, 'Scan the QR code nunchi-ears shows, or paste its link here.'),
    h('div', { class: 'settings__row' }, labelled('Address', earsUrl), labelled('Token', earsToken)),
  );
  const sonioxFields = h('div', { class: 'settings__soniox' }, labelled('Soniox API key', sonioxKey));
  const tableField = labelled('People at the table', tableSize, 'Nunchi will not invent more speakers than this.');
  const help = h('p', { class: 'settings__help' }, EARS_HELP);

  const update = () => {
    const chosen = engine.value;
    earsFields.hidden = chosen !== 'ears';
    sonioxFields.hidden = chosen !== 'soniox';
    tableField.hidden = chosen === 'soniox';
    help.textContent = chosen === 'soniox' ? SONIOX_HELP : EARS_HELP;
  };
  engine.addEventListener('change', update);

  pairing.addEventListener('input', () => {
    const link = parsePairingLink(pairing.value);
    if (!link) return;
    earsUrl.value = link.url;
    earsToken.value = link.token;
    engine.value = 'ears';
    pairing.value = '';
    update();
  });

  const root = h(
    'fieldset',
    { class: 'settings__listening' },
    h('legend', {}, 'Listening'),
    help,
    labelled('Engine', engine),
    earsFields,
    sonioxFields,
    h(
      'div',
      { class: 'settings__field' },
      h('span', { class: 'settings__label' }, 'I speak'),
      h('div', { class: 'settings__checks' }, ...speaks.map((s) => h('label', { class: 'settings__check' }, s.box, s.name))),
    ),
    tableField,
    extra,
  );

  return {
    root,
    inputs: { earsUrl, earsToken, sonioxKey },
    fill(s: ListeningSettings) {
      engine.value = s.engine;
      earsUrl.value = s.earsUrl;
      earsToken.value = s.earsToken;
      sonioxKey.value = s.sonioxKey;
      speaks.forEach((l) => (l.box.checked = s.speaks.includes(l.code)));
      tableSize.value = String(s.tableSize);
      update();
    },
    read(): ListeningSettings {
      const size = Math.round(Number(tableSize.value));
      return {
        engine: readEngine(engine.value),
        earsUrl: earsUrl.value.trim(),
        earsToken: earsToken.value.trim(),
        sonioxKey: sonioxKey.value.trim(),
        speaks: speaks.filter((l) => l.box.checked).map((l) => l.code),
        tableSize: size >= TABLE_MIN && size <= TABLE_MAX ? size : DEFAULT_SETTINGS.tableSize,
      };
    },
  };
}

const readEngine = (value: string): Settings['engine'] => (value === 'ears' || value === 'soniox' ? value : 'off');

function labelled(label: string, control: HTMLElement, help?: string): HTMLElement {
  return h(
    'label',
    { class: 'settings__field' },
    h('span', { class: 'settings__label' }, label),
    control,
    help ? h('span', { class: 'settings__help' }, help) : null,
  );
}
