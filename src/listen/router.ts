import type { Settings, SideId } from '../core/types';
import type { Segment } from './types';

/** The engine's role wins (so the owner saying "네" stays the owner); otherwise the guest language means family. */
export function route(segment: Pick<Segment, 'role' | 'language'>, langB: string): SideId {
  if (segment.role === 'owner') return 'a';
  if (segment.role === 'other') return 'b';
  return segment.language === langB ? 'b' : 'a';
}

export const allowedLanguages = (settings: Pick<Settings, 'langB' | 'speaks'>): string[] => [
  ...new Set([settings.langB, ...settings.speaks]),
];
