import type { ErrorKind, Message, SideId } from '../core/types';
import type { LiveEntry } from '../listen/present';

/** What the phones say to each other inside sealed frames (design §6). Both pages come from the same site. */

/** A message as a guest phone draws it: no technical error detail, and the speaker's label instead of the name list. */
export interface SharedMessage {
  readonly id: string;
  readonly from: SideId;
  readonly text: string;
  readonly translation: string;
  readonly status: Message['status'];
  readonly error?: ErrorKind;
  readonly speaker?: string;
  readonly label?: string;
  readonly lang?: string;
}

export type HostMessage =
  /** Start over with these languages and captions; `count` messages follow in `messages` batches. */
  | {
      readonly type: 'view';
      readonly v: 1;
      readonly lang: string;
      readonly other: string;
      readonly listen: string | null;
      readonly live: readonly LiveEntry[];
      readonly count: number;
    }
  | { readonly type: 'messages'; readonly messages: readonly SharedMessage[] }
  /** A new or changed message; `stream` is its translation so far. */
  | { readonly type: 'message'; readonly message: SharedMessage; readonly stream?: string }
  | { readonly type: 'live'; readonly entries: readonly LiveEntry[] }
  | { readonly type: 'listen'; readonly text: string | null }
  /** The owner's phone went to the background or came back. */
  | { readonly type: 'away'; readonly away: boolean };

export type GuestMessage =
  /** Asks for a `view`. */
  | { readonly type: 'join' }
  /** Translate a failed message again. */
  | { readonly type: 'retry'; readonly id: string };

const BATCH_MAX_BYTES = 48 * 1024; // under the relay's 64 KB a frame, with room for sealing

export function shareMessage(message: Message, label?: string): SharedMessage {
  const { id, from, text, translation, status, error, speaker, lang } = message;
  return { id, from, text, translation, status, ...(error && { error }), ...(speaker && { speaker, label }), ...(lang && { lang }) };
}

/** Splits messages into frames that fit through the relay. */
export function batches(messages: readonly SharedMessage[]): HostMessage[] {
  const encoder = new TextEncoder();
  const result: SharedMessage[][] = [];
  let bytes = Infinity;
  for (const message of messages) {
    const size = encoder.encode(JSON.stringify(message)).length + 1;
    if (bytes + size > BATCH_MAX_BYTES) {
      result.push([]);
      bytes = 0;
    }
    result.at(-1)!.push(message);
    bytes += size;
  }
  return result.map((batch) => ({ type: 'messages', messages: batch }));
}
