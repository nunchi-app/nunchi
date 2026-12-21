import type { ListenStop, UiStrings } from '../core/languages';
import type { SpeakerNames } from '../core/speakers';
import type { SideId } from '../core/types';
import { route } from './router';
import type { ListenState, Segment } from './types';

/**
 * A caption still being spoken, as drawn in both halves' live areas. `text` is the source; `draft`
 * is the translation into that half's language, once the live translator has one.
 */
export interface LiveEntry {
  key: string;
  own: boolean;
  label?: string;
  speaker?: string;
  text: string;
  draft?: string;
  lang: string;
}

const STOPS: readonly string[] = ['mic', 'auth', 'quota', 'connect', 'replaced'];
/** A cloud engine's own messages for the stops nunchi-ears words differently. */
const CLOUD_STOPS: Partial<Record<ListenStop, ListenStop>> = { auth: 'cloudAuth', connect: 'cloudConnect' };

/** Status line on the owner's half; null hides it. `source` is the nunchi-ears wss:// address or a cloud engine's name. */
export function ownerStatus(state: ListenState, detail: string | undefined, ui: UiStrings, source: string): string | null {
  if (state === 'listening') return `${ui.listening} · ${hostOf(source)}${recordingMark(detail, ui)}`;
  if (state === 'connecting') return `${ui.connecting} · ${hostOf(source)}`;
  if (state === 'reconnecting') return ui.reconnecting;
  if (state === 'paused') return ui.paused;
  if (state === 'failed') return stopReason(detail, ui, source);
  return detail === 'replaced' ? ui.listenStopped.replaced : null;
}

/** Status line on the guest half: only when the phone is really listening (or paused), so the family can trust it. */
export function guestStatus(state: ListenState, ui: UiStrings, detail?: string): string | null {
  if (state === 'listening') return `${ui.listening}${recordingMark(detail, ui)}`;
  return state === 'paused' ? ui.paused : null;
}

const recordingMark = (detail: string | undefined, ui: UiStrings): string => (detail === 'recording' ? ` · ● ${ui.recording}` : '');

function stopReason(detail: string | undefined, ui: UiStrings, source: string): string {
  const stop = STOPS.includes(detail ?? '') ? (detail as ListenStop) : 'connect';
  if (source.startsWith('wss://')) return ui.listenStopped[stop];
  return ui.listenStopped[CLOUD_STOPS[stop] ?? stop].replaceAll('{engine}', source);
}

export const speakerLabel = (
  key: string,
  names: SpeakerNames,
  ui: UiStrings,
  voices?: ReadonlyMap<string, string> | null,
): string => voices?.get(key) ?? names[key] ?? `${ui.speaker} ${key.slice(key.lastIndexOf(':') + 1).replace(/^v/u, '')}`;

/** A stable chip colour index (0–5) for a speaker key. */
export function speakerColor(key: string): number {
  let sum = 0;
  for (let i = 0; i < key.length; i += 1) sum += key.charCodeAt(i);
  return sum % 6;
}

export function liveEntries(
  live: Iterable<Segment>,
  side: SideId,
  langB: string,
  label: (key: string) => string,
  translation: (key: string) => string | undefined,
): LiveEntry[] {
  return [...live].map((segment) => {
    const own = route(segment, langB) === side;
    const draft = own ? undefined : translation(segment.key);
    return {
      key: segment.key,
      own,
      ...(segment.speaker && { label: label(segment.speaker), speaker: segment.speaker }),
      text: segment.text,
      lang: segment.language,
      ...(draft !== undefined && { draft }),
    };
  });
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
