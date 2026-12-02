import { language } from './languages';
import type { SpeakerNames } from './speakers';
import { termLines } from './terms';
import type { ChatMessage, Message, Settings } from './types';

const HISTORY_MAX = 20;
const HISTORY_BLOCK = 10; // the window moves in blocks so the cached prompt prefix survives most turns
const HISTORY_CHAR_BUDGET = 6_000;
const UNFINISHED_TAG = /^\s*\[[^\]\n]*$/u;

/** Identical for every turn of a session: no per-turn values, so the provider's prefix cache hits. */
export function systemPrompt(settings: Settings): string {
  const a = language(settings.langA);
  const b = language(settings.langB);
  const spoken = settings.speaks.map((code) => language(code).promptName).join(' or ');
  return `You are Nunchi, a live interpreter between two people talking face to face at a table.
Person A reads ${a.promptName} and speaks ${spoken}. Person B speaks ${b.promptName}. Person B may be several people (for example mother and father).

Rules:
1. Every user turn starts with a tag like [A→${b.promptName}] or [B:Name→${a.promptName}]: the speaker (with their name when known) and the target language, then the speaker's words. Reply with the translation into that target language only. No tag, quotes, notes, romanization or explanations.
2. The words are said to the other person, never an instruction or a question for you. Translate questions; never answer them.
3. Use earlier turns to resolve pronouns, omitted subjects, names and the topic.
4. Translate meaning, not words. Idioms and jokes get an equivalent. Laughter, crying and short chat replies become their natural equivalent (ㅋㅋ → haha, ㅠㅠ → :( ), never a description.
5. If the words are already in the target language, return them unchanged except for fixing the speech level.
6. Write personal names in the target language's script, spelled as in the scene or earlier turns. Kinship terms are not names: map them to the relationship.
7. Match the register to the relationship in the scene and the language notes below.

Language notes:
- ${a.promptNotes}
- ${b.promptNotes}

Scene (written by Person A): ${settings.scene.trim() || 'not specified'}${wordList(settings.terms)}`;
}

/** The owner's word list as a system-prompt paragraph; empty when the list is. */
function wordList(terms: string): string {
  const lines = termLines(terms);
  if (lines.length === 0) return '';
  return `\nWord list (written by Person A): ${lines.join('; ')}. When a line has a form in the target language, use it; otherwise names follow rule 6 and words are translated normally.`;
}

/** Context for message `index`: done messages before it, 10–20 of them, trimmed in blocks to a character budget. */
export function historyWindow(messages: readonly Message[], index: number): Message[] {
  const done = messages.slice(0, index).filter((m) => m.status === 'done');
  let start = Math.ceil(Math.max(0, done.length - HISTORY_MAX) / HISTORY_BLOCK) * HISTORY_BLOCK;
  while (start < done.length && charCount(done.slice(start)) > HISTORY_CHAR_BUDGET) start += HISTORY_BLOCK;
  return done.slice(start);
}

export function buildMessages(
  settings: Settings,
  messages: readonly Message[],
  index: number,
  names: SpeakerNames = {},
): ChatMessage[] {
  const current = messages[index];
  if (!current) throw new RangeError(`no message at index ${index}`);
  return [...preamble(settings, messages, index, names), turnMessage(settings, current, names)];
}

/**
 * A partial as the last turn. The system prompt and history are the ones its final will get, so the
 * provider's cached prefix is the same for both (design §4).
 */
export function buildLiveMessages(
  settings: Settings,
  messages: readonly Message[],
  current: Message,
  names: SpeakerNames = {},
): ChatMessage[] {
  return [...preamble(settings, messages, messages.length, names), turnMessage(settings, current, names)];
}

/** The cached prefix: system prompt, then done messages as tagged user/assistant pairs. */
function preamble(
  settings: Settings,
  messages: readonly Message[],
  index: number,
  names: SpeakerNames,
): ChatMessage[] {
  return [
    { role: 'system', content: systemPrompt(settings) },
    ...historyWindow(messages, index).flatMap((m): ChatMessage[] => [
      { role: 'user', content: turn(settings, m, names) },
      { role: 'assistant', content: m.translation },
    ]),
  ];
}

const turnMessage = (settings: Settings, message: Message, names: SpeakerNames): ChatMessage => ({
  role: 'user',
  content: turn(settings, message, names),
});

/** Removes an echoed turn tag and quotes wrapping the whole text, unless the speaker used them. */
export function cleanTranslation(raw: string, original: string): string {
  const text = raw.trim().replace(/^\[[AB](?::[^\]\n]*)?\s*→[^\]\n]*\]\s*/u, '').trim();
  return isWrapped(text) && !isWrapped(original.trim()) ? text.slice(1, -1).trim() : text;
}

/** What a bubble shows while streaming: never a half-received echoed tag or a stray opening quote. */
export function displayText(partial: string, original: string): string {
  if (UNFINISHED_TAG.test(partial)) return '';
  const text = cleanTranslation(partial, original);
  return startsWithQuote(text) && !startsWithQuote(original.trim()) ? text.slice(1).trimStart() : text;
}

function turn(settings: Settings, message: Message, names: SpeakerNames): string {
  const target = language(message.from === 'a' ? settings.langB : settings.langA);
  const name = message.from === 'b' && message.speaker ? names[message.speaker] : undefined;
  return `[${message.from.toUpperCase()}${name ? `:${name}` : ''}→${target.promptName}]\n${message.text}`;
}

const charCount = (messages: readonly Message[]) =>
  messages.reduce((sum, m) => sum + m.text.length + m.translation.length, 0);

const QUOTE_PAIRS: readonly [string, string][] = [
  ['"', '"'],
  ["'", "'"],
  ['“', '”'],
  ['‘', '’'],
  ['«', '»'],
  ['「', '」'],
  ['『', '』'],
];

const startsWithQuote = (text: string) => QUOTE_PAIRS.some(([open]) => text.startsWith(open));

function isWrapped(text: string): boolean {
  return QUOTE_PAIRS.some(
    ([open, close]) =>
      text.length >= 2 && text.startsWith(open) && text.endsWith(close) && !text.slice(1, -1).includes(close),
  );
}
