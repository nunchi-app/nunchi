import { isEarsToken, validateWsUrl } from '../core/storage';

/**
 * Reads `ears` and `token` from a pairing link (the QR code nunchi-ears prints), its `#…` part,
 * or the bare query text. Only a valid wss:// address and token are accepted.
 */
export function parsePairingLink(text: string): { url: string; token: string } | null {
  const trimmed = text.trim();
  const params = new URLSearchParams(trimmed.includes('#') ? trimmed.slice(trimmed.indexOf('#') + 1) : trimmed);
  const url = validateWsUrl(params.get('ears') ?? '');
  const token = params.get('token') ?? '';
  return url && isEarsToken(token) ? { url, token } : null;
}
