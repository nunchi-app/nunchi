import type { Settings, SideId } from '../core/types';
import type { Segment } from './types';

/**
 * The spoken language decides the side: the guest language is family, anything else is the owner.
 * The engine's `role` is not trusted for this: a speaker cluster that wrongly holds two people made
 * Korean family speech look like the owner's in a live run, hiding it from the owner. Routing by
 * language fails gently instead (the owner saying "네" shows up as a family turn).
 */
export function route(segment: Pick<Segment, 'language'>, langB: string): SideId {
  return segment.language === langB ? 'b' : 'a';
}

export const allowedLanguages = (settings: Pick<Settings, 'langB' | 'speaks'>): string[] => [
  ...new Set([settings.langB, ...settings.speaks]),
];
