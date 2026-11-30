import { LANGUAGES } from '../core/languages';
import { DEFAULT_SETTINGS } from '../core/storage';
import type { Settings } from '../core/types';
import { parsePairingLink } from '../listen/pairing';
import { h } from './dom';

type ListeningSettings = Pick<Settings, 'engine' | 'earsUrl' | 'earsToken' | 'speaks' | 'tableSize'>;

const TABLE_MIN = 2;
const TABLE_MAX = 12;

/** The Listening part of Settings: engine, pairing, the owner's spoken languages and table size. */
export function createListeningFields(extra?: HTMLElement) {
  const engine = h(
    'select',
    { name: 'engine' },
    h('option', { value: 'off' }, 'Off'),
    h('option', { value: 'ears' }, 'nunchi-ears (your Mac)'),
  );
  const text = (name: string, attrs: Record<string, string> = {}) =>
    h('input', { name, type: 'text', autocomplete: 'off', spellcheck: 'false', ...attrs });
  const pairing = text('pairing', { inputmode: 'url', placeholder: 'Paste the link nunchi-ears printed' });
  const earsUrl = text('earsUrl', { inputmode: 'url', placeholder: 'wss://…' });
  const earsToken = text('earsToken', { type: 'password' });
  const tableSize = h('input', { name: 'tableSize', type: 'number', min: String(TABLE_MIN), max: String(TABLE_MAX) });
  const speaks = LANGUAGES.map((l) => ({ code: l.code, box: h('input', { type: 'checkbox', name: 'speaks', value: l.code }), name: l.endonym }));

  pairing.addEventListener('input', () => {
    const link = parsePairingLink(pairing.value);
    if (!link) return;
    earsUrl.value = link.url;
    earsToken.value = link.token;
    engine.value = 'ears';
    pairing.value = '';
  });

  const root = h(
    'fieldset',
    { class: 'settings__listening' },
    h('legend', {}, 'Listening'),
    h('p', { class: 'settings__help' }, 'Audio goes only to your own nunchi-ears server. Transcripts stay on this device like typed messages; audio is never stored.'),
    labelled('Engine', engine),
    labelled('Pairing link', pairing, 'Scan the QR code nunchi-ears shows, or paste its link here.'),
    h('div', { class: 'settings__row' }, labelled('Address', earsUrl), labelled('Token', earsToken)),
    h('div', { class: 'settings__field' }, h('span', { class: 'settings__label' }, 'I speak'), h('div', { class: 'settings__checks' }, ...speaks.map((s) => h('label', { class: 'settings__check' }, s.box, s.name)))),
    labelled('People at the table', tableSize, 'Nunchi will not invent more speakers than this.'),
    extra,
  );

  return {
    root,
    inputs: { earsUrl, earsToken },
    fill(s: ListeningSettings) {
      engine.value = s.engine;
      earsUrl.value = s.earsUrl;
      earsToken.value = s.earsToken;
      speaks.forEach((l) => (l.box.checked = s.speaks.includes(l.code)));
      tableSize.value = String(s.tableSize);
    },
    read(): ListeningSettings {
      const size = Math.round(Number(tableSize.value));
      return {
        engine: engine.value === 'ears' ? 'ears' : 'off',
        earsUrl: earsUrl.value.trim(),
        earsToken: earsToken.value.trim(),
        speaks: speaks.filter((l) => l.box.checked).map((l) => l.code),
        tableSize: size >= TABLE_MIN && size <= TABLE_MAX ? size : DEFAULT_SETTINGS.tableSize,
      };
    },
  };
}

function labelled(label: string, control: HTMLElement, help?: string): HTMLElement {
  return h(
    'label',
    { class: 'settings__field' },
    h('span', { class: 'settings__label' }, label),
    control,
    help ? h('span', { class: 'settings__help' }, help) : null,
  );
}
