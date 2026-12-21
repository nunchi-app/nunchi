import { LANGUAGES } from '../core/languages';
import { isRoomSecret, validateWsUrl } from '../core/storage';

export interface RoomLink {
  /** The nunchi-ears wss:// address that passes the messages on. */
  readonly relay: string;
  readonly secret: string;
  /** The guest's language, so the page can speak it before it is connected. */
  readonly lang: string;
}

const GUEST_KEY = 'nunchi.guest.v1';

/** Everything secret sits after the `#`, which browsers never send to a web server. */
export const roomLink = (page: string, { relay, secret, lang }: RoomLink): string =>
  `${page}#${new URLSearchParams({ join: relay.replace(/^wss:\/\//u, ''), key: secret, lang })}`;

export const isRoomHash = (hash: string): boolean => /[#&]join=/u.test(hash);

/** Reads a room link's `#…` part; null when it is anything else. */
export function parseRoomLink(hash: string): RoomLink | null {
  const params = new URLSearchParams(hash.replace(/^#/u, ''));
  const join = params.get('join');
  const relay = join && validateWsUrl(`wss://${join}`);
  const secret = params.get('key') ?? '';
  const lang = LANGUAGES.find((l) => l.code === params.get('lang'))?.code;
  return relay && lang && isRoomSecret(secret) ? { relay, secret, lang } : null;
}

/** What a guest page starts with: a room, or only a sentence because there is none (any more). */
export type GuestStart = { readonly link: RoomLink } | { readonly closed: 'lost' | 'ended'; readonly lang: string };

/**
 * How this page was opened as a guest phone, or null when it is the app itself. The link leaves the address bar at once
 * and stays in the tab's own storage, so a reload works and closing the tab forgets it.
 */
export function takeRoomLink(storage: () => Storage = () => sessionStorage): GuestStart | null {
  const hash = location.hash;
  if (!isRoomHash(hash)) return stored(attempt(() => storage().getItem(GUEST_KEY)) ?? '');
  history.replaceState(null, '', location.pathname + location.search);
  const link = parseRoomLink(hash);
  attempt(() => (link ? storage().setItem(GUEST_KEY, hash) : storage().removeItem(GUEST_KEY)));
  return link ? { link } : { closed: 'lost', lang: new URLSearchParams(hash.slice(1)).get('lang') ?? navigator.language.slice(0, 2) };
}

/** The room has ended: forget its key, but keep a reloaded tab from opening the owner's setup page. */
export function forgetRoomLink(lang: string, storage: () => Storage = () => sessionStorage): void {
  attempt(() => storage().setItem(GUEST_KEY, `#ended=${lang}`));
}

function stored(hash: string): GuestStart | null {
  const link = parseRoomLink(hash);
  if (link) return { link };
  const lang = new URLSearchParams(hash.slice(1)).get('ended');
  return lang ? { closed: 'ended', lang } : null;
}

/** Storage can be blocked; then the page works until it is reloaded. */
function attempt<T>(use: () => T): T | null {
  try {
    return use();
  } catch {
    return null;
  }
}
