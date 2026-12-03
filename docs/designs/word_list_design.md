# Word list — design

Status: built 2026-12-02; **Whisper prompt removed 2026-12-04** after the first real conversation (see §5a). Owner's go-ahead the same day, after looking at Luna Translator's structured
term pairs. Goal: names and the Korean words the owner drops into English come out right, in every engine
and in the translation.

## 1. Problem

- Speech recognition misspells names ("yabin" for Yebin) and writes the owner's Korean words inside
  English phonetically ("NEMSEE" for 냄새), or drops them.
- The scene text reaches DeepSeek and Soniox, but neither Deepgram nor Whisper (nunchi-ears).

## 2. Measurement (2026-12-02, synthetic clips, nunchi-ears Whisper large-v3-turbo, languages ko + en)

Clips made with macOS voices (Daniel for English, Yuna for Korean, joined with 80 ms gaps). Prompt:
`Yebin, 예빈, 냄새, 김치`.

| Clip | No list | List as Whisper prompt | List + listed Hangul allowed in English |
|---|---|---|---|
| "Yesterday Yebin cooked dinner…" | `yabin` | `Yebin` | `Yebin` |
| "Wait, what is that 냄새 coming from the kitchen?" | `… NEMSEE Coming from…` | dropped (script check) | `… 냄새 Coming from the kitchen?` |
| "Yebin, can you pass me the 김치 please?" | `… the... Please? Please` (김치 lost) | dropped (script check) | `Yebin, can you pass me the, 김치, please?` |
| "예빈아, 밥 먹었어? 오늘 저녁은 내가 할게." | right | right | right |
| "김치" alone | — | — | `김치`, avg log-prob −0.04 |
| 1 s of white noise | `So` | `김치` | `김치`, avg log-prob −1.40 (prompt leaking) |

So the prompt only helps if an English line may contain the listed Korean words, and a line made only of
listed words with a low log-probability is the prompt leaking, not speech.

## 3. The list

Settings → "Words and names", a textarea under Scene: one entry per line, up to 30 lines, each line at most
60 characters, 1,000 characters in all (sanitized like the scene). A line names one thing; `=` joins the
ways it is written or said: `Yebin = 예빈`, `냄새 = smell`, `Seongsu`. Empty lines and pieces are dropped,
duplicates kept once. Help text: "Names and words people say, one per line. Use = for the same name in
another script or a fixed translation (Yebin = 예빈). Sent to the speech engine and the translator."

`src/core/terms.ts`: `termLines(text): string[][]` (the pieces of each line) and `termPieces(text):
string[]` (every piece once, in order, at most 50).

## 4. Where it goes

| Consumer | How |
|---|---|
| DeepSeek | System prompt, after the scene: `Word list (written by Person A): Yebin = 예빈; 냄새 = smell; Seongsu. Spell these as listed; a line with = lists the same name or word, use the side in the target language.` Only when the list is not empty. |
| Soniox | `context.terms`: the pieces (the scene stays `context.text`). |
| Deepgram | One `keyterm` query parameter per piece (Nova-3 keyterm prompting, multilingual; at most 50 pieces stays well under its 500-token limit). |
| nunchi-ears | `hello.terms`: the pieces. See §5. |

`ListenOptions` gains `terms: readonly string[]` (the pieces); the app builds it from the settings like the
languages. A change to the list restarts listening like the other listening fields (`LISTENING_FIELDS`).

## 5. nunchi-ears

- Protocol: `hello.terms`, optional list of strings; at most 50, each 1–60 characters after trimming, no
  control characters; invalid → `bad_request`. Older PWAs send none; older servers ignore it.
- Whisper: every decode (final and partial) gets `prompt = ", ".join(terms)` (mlx-whisper
  `DecodingOptions.prompt`), none when the list is empty.
- Script check: for a non-Korean hypothesis, a Hangul word is allowed when it is a listed term or starts with
  one (Korean particles attach: 예빈아, 김치를). Any other Hangul still rejects the hypothesis.
- Prompt leak: a hypothesis whose words are all listed terms (or start with one) and whose average
  log-probability is below −1.0 is dropped.

### 5a. Measured on a real conversation (2026-12-03): the Whisper prompt is gone

The first real test (owner and Yebin, 7 minutes, recorded with consent, list `necmi = 네즈미`) was replayed
through the final decode path in three ways:

| Whisper prompt | Result |
|---|---|
| the list, as built | ~20 of the owner's English lines came out as Korean or as the listed words (`Right now I'm focusing on Turkish, Korean and English…` → `지금`; `Why not? I can make my own application…` → `네, 왜 안? 제가 제`; a 4.6 s line dropped by the script check). Those decodes also re-ran at temperature 0.4 and on both languages, taking 4–5 s each and holding up every line behind them (waits up to 11 s). |
| none | The owner's English correct; Yebin's Korean the same as with the list, except her name for the owner came out `레즈미`/`내즈미` instead of `네즈미`. |
| only the pieces in the decode's script (Latin to English decodes, Hangul to Korean) | Korean names right, but `necmi` leaked into English decodes (`o, necmi mi`, `necmi` for whole lines). |

So nunchi-ears no longer prompts Whisper: the list keeps allowing listed Hangul words in English lines (script
check), and still reaches DeepSeek, Deepgram and Soniox. The leak filter went with the prompt. The synthetic
gains in §1 (`yabin` → `Yebin`, `NEMSEE` → `냄새`) are lost; a Korean-only prompt for Korean decodes could bring
back Korean name spelling, to be measured on the next recording before it returns.

## 6. Tests

- PWA: `terms.ts` (lines, `=`, trimming, duplicates, limits); storage sanitizing; prompt text with and
  without a list; Soniox config `context.terms`; Deepgram URL `keyterm` values; ears hello `terms`; settings
  field fill/read and restart on change.
- nunchi-ears: `parse_hello` with and without terms and each invalid case; decode passes the prompt; the
  script check with listed words, particles and unlisted Hangul; the leak filter at −0.04 and −1.40.
- Measurement: the probe of §2 re-run through the changed code paths.

## 7. Review resolutions (2026-12-02) — override §3–§6 where they differ

| # | Finding | Resolution |
|---|---|---|
| 1 | The prompt changes `no_speech_prob` (read after the prompt), which the silence filters and the retry rule were tuned on; a retry at 0.4 can turn a leak into something that passes | When a prompt is used, `WhisperASR.decode` replaces `no_speech_prob` with the promptless value (one decoder step at start-of-transcript, softmax over all tokens, index `tokenizer.no_speech`). `decode_with_fallback` never retries a decode that is a leak (all words listed); the leak check lives in `hallucination()` so partials get it too. |
| 2 | A line of only listed Hangul passes as English, so the wrong language can win; "starts with a term" is too loose | A non-Korean line may hold listed Hangul words only if it also has a Latin word. A Hangul word counts as listed when it equals a listed Hangul piece or is one followed by at most 2 more syllables (particles: 예빈아, 김치를). |
| 3 | mlx-whisper keeps only the last 223 prompt tokens and stops at 448 tokens in all | The server builds the prompt from whole pieces in order and stops before 100 tokens (`tokenizer.encode`). VAD caps an utterance at 8 s, so the token cap (≤ ~140) plus the prompt stays under 448. |
| 4 | Deepgram's 500-token keyterm limit is about tokens, Hangul is long in a URL, and a refused handshake would read as "Can't reach Deepgram" | Deepgram gets at most the first 20 pieces and at most 300 characters in all. Unverified with a live key; noted in code as a shortcut. |
| 5 | "Spell these as listed" fights prompt rule 6 for single-piece lines and can force a noun | The prompt says: use the listed form in the target language when the line has one; otherwise names follow rule 6 and words are translated normally. |
| 6 | An invalid entry would end the session; control characters survive the scene-style sanitizing | The app strips control characters; the server drops invalid entries (logged) and keeps the first 50 instead of rejecting the hello. |
| 7 | Help texts become wrong | Soniox: "Audio, the scene text and the word list go to Soniox…". Deepgram: "Audio and the word list go to Deepgram servers (US) while listening; the scene text stays on this phone…". |
| 8 | `string[][]` and the 30-line limit add nothing | `termLines(text): string[]` (cleaned lines) and `termPieces(text): string[]`; no line-count limit. |

## 8. Build plan

Code and comments in English, small functions (crapper < 10, dryer clean). No commits.

### nunchi-ears (`/Users/necmikural/Documents/projects/nunchi-ears`)

- `protocol.py`: `Hello.terms: tuple[str, ...] = ()`. `parse_hello` reads `data.get("terms", [])`: if not a list, ignore it (log a warning); each item kept only if it is a string whose stripped form is 1–60 characters with no control characters; keep the first 50 kept items; log how many were dropped.
- `filters.py`:
  - `listed_hangul(word, terms) -> bool`: `word` (Hangul only) equals a Hangul term or starts with one and has at most 2 more syllables.
  - `script_ok(text, language, terms=())`: Korean unchanged; otherwise every Hangul word must be listed and the text must also contain a Latin word (`_LATIN_WORD`); with no Hangul it passes as today.
  - `leak(text, avg_logprob, terms) -> bool`: terms non-empty, the text has at least one word, every word (letters only, lower-cased) is a listed term or a listed Hangul word with particles, and `avg_logprob < LEAK_LOGPROB` (−1.0).
  - `hallucination(..., terms=())` returns `"listed"` when `leak(...)` (checked after "empty").
- `asr.py`:
  - `WhisperASR.prompt(terms) -> str | None`: `", "` join of whole pieces in order while the encoded length stays under `PROMPT_TOKENS = 100`; None for no terms.
  - `WhisperASR.no_speech(features) -> float`: promptless start-of-transcript no-speech probability.
  - `WhisperASR.decode(features, language, temperature, max_tokens=None, prompt=None)`: passes `prompt` to `DecodingOptions`; with a prompt, replaces `no_speech_prob` with `self.no_speech(features)`.
  - `decode_with_fallback(asr, features, language, max_tokens=None, terms=(), prompt=None)`: no retry when `leak(hyp.text, hyp.avg_logprob, terms)`.
  - `transcribe(..., terms=())` and `transcribe_partial(..., terms=())`: build the prompt once per call (`asr.prompt(terms)`), pass it to every decode, and pass `terms` to `script_ok`.
- `pipeline.py`: pass `self._hello.terms` to `transcribe`, `transcribe_partial` and both `hallucination` calls.
- Tests (pytest, existing style; the Whisper model is faked where the current tests fake it): `parse_hello` keeps, trims, drops and caps terms and ignores a non-list; `script_ok` with listed words, particles (예빈아, 김치를), a 3-syllable tail rejected, unlisted Hangul rejected, all-Hangul English line rejected; `leak` at −0.04 (kept) and −1.40 (dropped), a mixed line never a leak; `hallucination` returns "listed"; `prompt` keeps whole pieces under the budget and drops the rest; `decode` passes the prompt and replaces no-speech; `decode_with_fallback` does not retry a leak; pipeline passes terms through.

### nunchi PWA (`/Users/necmikural/Documents/projects/nunchi`)

- `src/core/terms.ts` (new): `termLines(text: string): string[]` — split on newlines, strip control characters (`/[\u0000-\u001f\u007f-\u009f]/gu` → space), collapse spaces around `=`, trim, drop empty lines and duplicates; `termPieces(text: string): string[]` — split each line on `=`, trim, drop empties and duplicates, keep the first 50, each at most 60 characters (longer pieces dropped). Tests in `terms.test.ts`.
- `types.ts`: `Settings.terms: string` after `scene`. `storage.ts`: default `''`, loaded like the scene (`str(...).slice(0, 1000)`).
- `settings-dialog.ts`: textarea `terms` (rows 3, maxlength 1000, placeholder `Yebin = 예빈\n냄새 = smell`) right after Scene, label "Words and names", help "Names and words people say, one per line. Use = for the same name in another script or a fixed translation (Yebin = 예빈). Sent to the speech engine and the translator."; fill and read (trimmed).
- `prompt.ts`: when `termLines(settings.terms)` is not empty, append after the scene line: `\nWord list (written by Person A): ${lines.join('; ')}. When a line has a form in the target language, use it; otherwise names follow rule 6 and words are translated normally.`
- `listen/types.ts`: `ListenOptions.terms: readonly string[]`. `app.ts`: `options()` adds `terms: termPieces(this.settings.terms)`; `LISTENING_FIELDS` adds `terms`.
- `listen/ears.ts`: hello adds `terms` (only when non-empty).
- `listen/soniox.ts`: `config()` puts `terms` into `context.terms` when non-empty (with or without the scene text).
- `listen/deepgram.ts`: `listenUrl(sampleRate, languages, terms)` appends `keyterm` for the first 20 pieces while their total length stays at most 300 characters; comment `// shortcut: limits not checked against a live key; raise them once a real stream with Hangul keyterms is seen to work`.
- `ui/listening-fields.ts`: the two help texts of §7 row 7.
- Tests: update every `ListenOptions` literal in tests (add `terms: []`), `prompt.test.ts` (with and without a list, single-piece line), `soniox.test.ts` (context.terms), `deepgram.test.ts` (keyterm values and limits), `ears.test.ts` (hello terms), `storage.test.ts` (terms round-trip and the round-trip literal), `app.voice.test.ts` or `app.test.ts` (the field saves and reaches the engine options).

## 9. As built (2026-12-02)

Re-run of §2 through the changed nunchi-ears code (`transcribe` + `hallucination`, terms `Yebin, 예빈, 냄새, 김치`):

| Clip | No list | With the list |
|---|---|---|
| "Yesterday Yebin cooked dinner…" | `yabin` | `Yebin` |
| "…what is that 냄새 coming from the kitchen?" | `NEMSEE` | `냄새` |
| "…pass me the 김치 please?" | 김치 lost, "Please. Please" | `Yebin, can you pass me the, 김치, please?` |
| Korean sentence | right | right |
| "김치" alone | `김치` | `김치` |
| 1 s of noise | `I'm going to go.` | dropped ("listed") |
| Partial of the 김치 line | — | `Yebin, can you pass me the, 김치, please?` |

Still weak: a lone shouted "Yebin!" (under 1 s) comes out `Yabin` with or without the list.
A line holding only `=` is ignored. Deepgram keyterm limits (20 pieces, 300 characters) are unverified
with a live key.
