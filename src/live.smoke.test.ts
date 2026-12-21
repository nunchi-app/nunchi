/**
 * Opt-in checks against the real DeepSeek API (they cost a few tokens). Skipped unless
 * NUNCHI_LIVE=1 and DEEPSEEK_API_KEY are set, so a key in your shell profile never makes `npm test` call the API:
 *   DEEPSEEK_API_KEY=sk-... npm run test:live
 * LLM output varies; these assert the behaviours the prompt exists to guarantee.
 */
import { describe, expect, it } from 'vitest';
import { buildMessages } from './core/prompt';
import { DEFAULT_SETTINGS } from './core/storage';
import { translateStream } from './core/translator';
import type { Message, Settings, SideId } from './core/types';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const apiKey = env.NUNCHI_LIVE === '1' ? (env.DEEPSEEK_API_KEY ?? '') : '';
const settings: Settings = {
  ...DEFAULT_SETTINGS,
  apiKey,
  scene: "Dinner at my partner's parents' home. I am their daughter's partner, meeting them for the first time.",
};

const done = (id: string, from: SideId, text: string, translation: string): Message => ({
  id,
  from,
  text,
  translation,
  status: 'done',
});

const KOREAN_WORDS = 'necmi = 네즈미\n아버님\n어머님';

async function translate(history: Message[], from: SideId, text: string, terms = ''): Promise<string> {
  const messages = [...history, { id: 'new', from, text, translation: '', status: 'pending' as const }];
  const chat = buildMessages({ ...settings, terms }, messages, history.length);
  const raw = await translateStream({ ...settings, messages: chat });
  return raw.trim();
}

describe.skipIf(!apiKey)('live DeepSeek smoke', { timeout: 40_000 }, () => {
  it('speaks to the parents politely and never as 당신', async () => {
    const out = await translate([], 'a', 'Are you tired?');
    expect(out).toMatch(/(요|니다|니까|세요)[?.!]?$/u);
    expect(out).not.toContain('당신');
  });

  it('translates a question instead of answering it', async () => {
    const out = await translate([], 'a', 'What time is it?');
    expect(out).toMatch(/(\?|까)$/u);
    expect(out).not.toMatch(/\d/);
  });

  it('carries a person from earlier turns into an omitted subject', async () => {
    const history = [done('1', 'b', '제 남동생 민준이는 서울에 살아요.', 'My younger brother Min-jun lives in Seoul.')];
    const out = await translate(history, 'b', '의사예요.');
    expect(out).toMatch(/\b(He|Min-?jun)\b/);
  });

  // Phase 2 of docs/designs/mixed_language_design_draft.md §5: if the first of these fails, the word list alone is
  // not enough and wordList() needs the sentence about phonetic spellings.
  it('reads a listed Korean word that speech recognition wrote phonetically', async () => {
    const out = await translate([], 'a', 'The abonem or abonem, so they can hear in Korean when I am talking.', KOREAN_WORDS);
    expect(out).toMatch(/아버님|어머님/u);
  });

  it.each(['Yeah, I can actually.', 'Ah yes, I made this one.', 'Let me see, it is a bit slow.'])(
    'does not hear listed words in ordinary English: %s',
    async (text) => {
      expect(await translate([], 'a', text, KOREAN_WORDS)).not.toMatch(/네즈미|아버님|어머님/u);
    },
  );

  it('keeps Korean the owner already typed in Korean', async () => {
    const out = await translate([], 'a', '잘 먹겠습니다!');
    expect(out).toMatch(/[가-힣]/u);
    expect(out).not.toMatch(/[A-Za-z]/);
  });
});
