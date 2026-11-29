import type { Message, SideId } from '../core/types';
import type { Segment } from './types';

/** A final segment as a pending conversation message; null when nothing was said. */
export function segmentToMessage(segment: Segment, from: SideId, id: string): Message | null {
  const text = segment.text.trim();
  if (!text) return null;
  return {
    id,
    from,
    text,
    translation: '',
    status: 'pending',
    ...(segment.speaker && { speaker: segment.speaker }),
    lang: segment.language,
  };
}

/**
 * Appends `incoming` to the newest message when it is the same speaker's voice turn that has not
 * started translating, so a busy table does not outrun the serial translation queue.
 */
export function coalesce(
  messages: readonly Message[],
  incoming: Message,
  canMerge: (id: string) => boolean,
): readonly Message[] | null {
  const last = messages.at(-1);
  const sameTurn = last?.speaker !== undefined && last.speaker === incoming.speaker && last.from === incoming.from;
  if (!last || !sameTurn || last.status !== 'pending' || !canMerge(last.id)) return null;
  return [...messages.slice(0, -1), { ...last, text: `${last.text} ${incoming.text}` }];
}
