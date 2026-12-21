/**
 * End-to-end sealing for two-phone mode (docs/designs/two_phone_design_draft.md §5). One secret travels in the QR code;
 * the relay only ever learns the room id made from it.
 */

const NONCE_BYTES = 12;
const SECRET_BYTES = 32;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface RoomKeys {
  /** What the relay knows the room by. */
  readonly id: string;
  /** Seals what the owner's phone says; the other key seals what guests say. */
  readonly host: CryptoKey;
  readonly guest: CryptoKey;
}

export const newSecret = (): string => base64url(crypto.getRandomValues(new Uint8Array(SECRET_BYTES)));

export async function roomKeys(secret: string): Promise<RoomKeys> {
  const base = await crypto.subtle.importKey('raw', fromBase64url(secret), 'HKDF', false, ['deriveBits', 'deriveKey']);
  const derive = (info: string) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: encoder.encode(info) });
  const key = (info: string) =>
    crypto.subtle.deriveKey(derive(info), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const [id, host, guest] = await Promise.all([
    crypto.subtle.deriveBits(derive('nunchi room v1 id'), base, 128),
    key('nunchi room v1 host'),
    key('nunchi room v1 guest'),
  ]);
  return { id: base64url(new Uint8Array(id)), host, guest };
}

/** Seals messages one way and opens them the other way, both in the order of the calls. */
export class Channel {
  private readonly session = base64url(crypto.getRandomValues(new Uint8Array(9)));
  private count = 0;
  private readonly heard = new Map<string, number>(); // the last counter of every sender's session
  private sealing: Promise<unknown> = Promise.resolve();
  private opening: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly sendKey: CryptoKey,
    private readonly receiveKey: CryptoKey,
  ) {}

  /** A random nonce, then the sealed `[session, counter, message]`. */
  seal(message: object): Promise<Uint8Array<ArrayBuffer>> {
    this.count += 1;
    const plain = encoder.encode(JSON.stringify([this.session, this.count, message]));
    const sealed = this.sealing.then(async () => {
      const iv = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
      const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.sendKey, plain));
      const frame = new Uint8Array(NONCE_BYTES + body.length);
      frame.set(iv);
      frame.set(body, NONCE_BYTES);
      return frame;
    });
    this.sealing = sealed.catch(() => undefined);
    return sealed;
  }

  /** The message, or null for one that was changed, sealed with another key, or heard before. */
  open(frame: Uint8Array<ArrayBuffer>): Promise<unknown> {
    const opened = this.opening.then(() => this.read(frame)).catch(() => null);
    this.opening = opened;
    return opened;
  }

  private async read(frame: Uint8Array<ArrayBuffer>): Promise<unknown> {
    const iv = frame.subarray(0, NONCE_BYTES);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, this.receiveKey, frame.subarray(NONCE_BYTES));
    const [session, count, message] = JSON.parse(decoder.decode(plain)) as [string, number, unknown];
    if (count <= (this.heard.get(session) ?? 0)) return null;
    this.heard.set(session, count);
    return message;
  }
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

function fromBase64url(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
}
