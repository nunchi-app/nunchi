export type SpeakerNames = Readonly<Record<string, string>>;

const NAME_MAX = 24;

/** Names go inside prompt tags like [B:Baba→English]: no brackets, arrows or line breaks. */
export function cleanSpeakerName(raw: string): string {
  return raw
    .replace(/[[\]→\n\r]+/gu, (m) => (/\s/u.test(m) ? ' ' : ''))
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, NAME_MAX);
}

/** A new map with `key` named `name`; an empty name removes the entry. */
export function renameSpeaker(names: SpeakerNames, key: string, name: string): SpeakerNames {
  const clean = cleanSpeakerName(name);
  const { [key]: _old, ...rest } = names;
  return clean ? { ...rest, [key]: clean } : rest;
}
