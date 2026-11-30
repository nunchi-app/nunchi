# Listen mode v3 — design draft (rev 2)

Status: revised after the goldfish review, 2026-11-30 (resolutions in §11). Inputs:
`voice_v3_concepts_brief.md` (feedback, measurements, the owner's decisions) and `voice_design_draft.md`
(v2, unchanged except where stated). Repos: `nunchi` (PWA) and `nunchi-ears` (server, "ears").

Terms used below:
- **hello.languages**: the list the PWA sends when it connects, family language first, then the owner's
  languages (e.g. `["ko", "en"]`, or `["ko", "en", "tr"]` when the owner also speaks Turkish).
- **segment id**: the server's id for one utterance; its live captions (partials) and its final share it.
- **speaker cluster**: the server's group of utterances judged to be one voice (CAM++ embeddings, cosine
  similarity; a new cluster needs < 0.45 to every existing one).
- **role**: the server's hint that a cluster is the owner (`owner`), someone else (`other`) or unknown (`null`).

## 1. Brief questions, answered

| Brief question | Answer | Where |
|---|---|---|
| Live lane engine: SenseVoice or trimmed Whisper? | Trimmed Whisper for both lanes; one engine. SenseVoice kept as an alternative | §3, §10 |
| Is `role` reliable enough? | Not as a router. It is only an override for the owner's Korean, made sticky, with a one-tap correction | §5 |
| Owner's half for his own Korean: gloss or original? | Original only (decision 3: "as said"). The gloss is deferred until the next dinner shows whether it is needed | §5.2 |
| How is "not mixing up the others" measured? | A synthetic smoke test in P1, then the real gate: per-line speaker labels in the next dinner's log | §8, §9 |

## 2. Targets and latency budget

| Metric | v2 | v3 target | Mechanism | Test |
|---|---|---|---|---|
| First word of a line → first translated live caption | none | p50 ≤ 2.0 s | §3.1, §4 | §8 T3 |
| Live caption refresh while the speaker talks | none | at least every 1.5 s | §3.1, §4 | §8 T3 |
| End of speech → some translated text on screen | 2.4 s | p50 ≤ 0.5 s (the live caption stays until the final) | §4 hand-off | §8 T3 |
| End of speech → final translation complete | 2.4 s (2.2–2.5) | p50 ≤ 1.8 s | §3.2 | §8 T3 |
| Real lines dropped by the guards | 4 in 2 min | 0 of the scripted lines | P0, §8 P1 | §8 T1, T3 |
| Owner's Korean/mixed lines reaching the family's half | wrong side | all, once the owner is known | §5 | §8 T2 unit tests; dinner log |
| Speaker purity | not measured | ≥ 90 % (synthetic smoke test) | unchanged clustering | §8 T4; dinner log |

Final-lane budget (M3, from the brief's measurements): the speculative final starts at 0.3 s of silence
(`Speculated`, so the silence is paid once) → trimmed encoder ≈ 0.35 s → decode ≈ 0.15 s → tunnel ≈ 0.1 s →
DeepSeek, full line ≈ 0.9 s = **≈ 1.8 s**. The DeepSeek stage cannot get much cheaper, so the perceived gap
is closed by the live caption, not by the final.

Live budget: a partial starts after 1.0 s of speech → trimmed partial ≈ 0.3 s → tunnel ≈ 0.1 s → DeepSeek
first tokens ≈ 0.4 s = **≈ 1.8 s** from the first word; then a new caption every ~1–1.5 s.

## 3. Speech recognition (ears)

One engine, Whisper large-v3-turbo on the GPU worker, with the encoder trimmed to the audio.

### 3.1 Live lane (partials)

- Trimmed encoder (§3.3) on the utterance so far (at most the last 8 s), decode in the utterance's locked
  language as today (`transcribe_partial`), token cap `PARTIAL_TOKENS_PER_S × seconds + 4`.
- Cadence: from `PARTIAL_FROM_S = 1.0` s of speech (was 1.5), then every `PARTIAL_MIN_GAP_S = 0.6` s (was 1.0)
  or twice the last partial's cost, whichever is longer. Finals keep priority: no partial starts while a
  final is queued (as today), and a running partial now costs ≈ 0.3 s instead of ≈ 1–2 s.
- Speaker on partials: the CAM++ label is computed once, on the first partial, and reused for later
  partials of the same utterance (today it runs on every partial).
- Guards for partials: unchanged (`hallucination` on the partial's decode).

### 3.2 Final lane

- Trimmed encoder (§3.3), then everything as today: language restricted to hello.languages, dual decode when
  unsure, the temperature-0.4 fallback, diarization split for ≥ 2 s, `hallucination` with the `89cffbd` slack.
- Script checks: strict as today, except for pieces whose speaker is the owner cluster (§5.3).
- Timing log, one INFO line per final piece: segment id, speaker, role, language, queue wait, encode, decode,
  retry (yes/no), total seconds. `transcribe` returns its timings alongside the hypothesis.

### 3.3 Trimmed encoder

- The mel is padded to `max(audio + 1.0 s, MIN_CTX_S)` (in 10 ms frames, rounded to even) instead of 30 s;
  the encoder's positional embedding is sliced to half that many positions (the whisper.cpp `audio_ctx`
  technique).
- Implementation lives in `asr.py`: `WhisperASR.encode` slices `encoder._positional_embedding` for the call
  (the GPU worker is single-threaded) and restores it; `mlx_whisper.decoding.DecodingTask._get_audio_features`
  is patched once to accept features whose last dimension is `n_audio_state` (today it re-encodes anything
  not shaped 1500 × n_state). `mlx-whisper` is pinned to the tested version, and a regression test checks
  the patch still applies.
- Guards (two): the token cap above (final lane: `FINAL_TOKENS_PER_S × seconds + 8`), and a retry with the
  full 30 s window when the cap is hit or `filters._looping` fires. Retries are logged.
- `MIN_CTX_S`, `PARTIAL_TOKENS_PER_S` and `FINAL_TOKENS_PER_S` are set from P1's measurements (Korean is
  token-heavy, so the caps come from measured tokens per second, not guesses).

#### P1 results (T1, 2026-11-30)

The machine was heavily loaded during the runs (load average ~290 from another project's mutation tests), so
absolute times are pessimistic; full and trimmed ran interleaved, so the comparison holds.

- **A short window makes the decoder repeat itself.** With `audio + 1 s`, 3 s or 5 s windows the decoder
  rarely emits end-of-text and repeats the sentence (`Yes. Yes. Yes. …`, `잘 몰랐습니다 잘 몰랐습니다 …`):
  4 of 21 clips matched the full-window text. The first spike's good result came from 4–5 s clips.
- **An 8 s window plus a token cap plus cutting the repeat works.** Cap `8 tokens/s × speech + 8`, then keep the
  tokens up to the first exact repeat of the opening tokens (`cut_repeat`). On the 11 scripted lines of 1 s or
  more (no Konglish), mean character error against the script: full 0.034, 8 s window 0.041. Time
  (encode + decode) p50: full 2.49 s, 8 s window 0.82 s (max 1.05 s). 10 s and 15 s windows were not better.
- **The one failure is very short speech:** `네.` (0.2 s) became `D`/`대` in every trimmed setting (full: exact).
  `Yes.` (0.4 s) was fine. Such a decode fails the script and short checks and is dropped, which costs less
  than a full-window decode (1.9–4.6 s under load) for every short phrase.
- Measured full-window tokens per second: 1.9–5.6 for scripted lines, 6.7 for `네.`; so a cap of 8/s + 8 leaves
  room. Konglish: Whisper spells English loanwords in Hangul or letter by letter (`W E K E N D`) in every
  setting; the trimmed window was closer to the script on 2 of the 4 lines.
- **Chosen:** `MIN_CTX_S = 8.0`, cap `8 × speech + 8` tokens for finals and partials, `cut_repeat` on every
  trimmed decode, full-window retry only when the cut decode still hits the cap or loops and the speech is
  1 s or more.

#### P1 results (short phrases, 2026-11-30)

- `감사합니다.` from 5 voices at 2 speeds: kept 10 of 10 (speech 0.64–1.02 s, no-speech 0.00). The dinner's
  "short" drop is not reproduced with TTS; likely a sub-0.4 s VAD span or room noise. Not acted on; the
  dinner log's `dropped … (short)` lines will show what is lost.
- `네.` and `응.` (0.26–0.29 s) are dropped by design: some never reach the 0.25 s VAD onset, the rest fail
  the 0.4 s short rule. Accepted for v3: one-syllable backchannels are lost.
- **Short Korean from Apple's Eloquence voices (Eddy, Grandpa) comes out in English letters or as English
  words:** `감사합니다` → `Kamsaamnita.`, `맞아요` → `Bye-bye.`. Cause: on short audio Whisper's language
  detection gives them p(ko) 0.26–0.41 (the natural Yuna voice: 1.00), and the language term in the dual
  decode's score then outweighs the Korean decode's better log-probability. No such line appeared in the
  real dinner log, so v3 does not change it; the dinner log decides.

#### P1 results (T4, 2026-11-30)

24 scripted lines (Yuna, Eddy, Flo, Grandpa, Sandy × 4 Korean, Samantha × 4 English), real models, real time:

- Purity: 22 of 22 matched finals carry their voice's majority label; Eddy and Grandpa share one label (Apple
  derives Grandpa from Eddy's voice; the server's own e2e test notes CAM++ scores them 0.55–0.8).
- Owner role: all 4 Samantha lines got `role: owner`; no Korean voice got it.
- 4 of 26 finals were wrong-language text from split or short Korean pieces (`It's a must-it show.`,
  `I'm sorry, I'm sorry.`, `Yo, June.`, one mixed with Japanese kana), all from Eloquence voices; the same
  weakness as above.
- Conclusion: no clustering change for v3 (as planned); the wrong-language decode of short pieces is the
  next ASR issue to watch in the dinner log.

## 4. Live translation (PWA)

New module `src/listen/live-translator.ts`; the serial queue for finals is unchanged.

Contract:
- **Key** = segment id. At most one live request in flight per key, and at most 2 live requests in total.
  Finals never wait for live requests (separate path).
- **Latest wins.** A new partial for a key with a request in flight replaces the waiting text; a new request
  starts only if the text grew by at least one word or 4 characters.
- **Routing** of a partial uses the same rule as finals (§5.2), from the partial's language, role and speaker.
- **Prompt:** `buildLiveMessages(settings, messages, partial, names)` reuses `historyWindow` (blocks of 10, so
  the cached prefix is the same as the finals') and appends the partial with its usual tag. No `max_tokens`
  (the translator treats `finish_reason: length` as an error today).
- **Display:** live captions on the reader's half, both halves (today only the owner's half gets them):
  translation large, source small and dimmed under it; the source alone until the first translation.
  `liveEntries` and the pane API change to carry `{source, translation?, side}`.
- **Hand-off:** when the final for the key arrives, any live request for it is aborted and later results are
  ignored. If the final keeps the id, is not merged into a waiting message (`coalesce`), and lands on the
  same side as the caption, its pending bubble shows the last live translation, dimmed, until the final
  translation's first token. Otherwise the caption is simply removed.
- **Aborted** on `drop`, Clear conversation and listening stop. **Failures** are silent.
- **Cost:** about one live request per second of speech. For a dinner with ~25 minutes of speech: ~1,500
  requests, mostly cached prefix. The estimate is under $1; verify against DeepSeek usage after the next dinner.

## 5. Speakers and routing

### 5.0 Amendment after the second test (2026-11-30): speaker first, sides are reading languages

The second test (owner and Yebin, ~76 lines) showed that the people at the table are bilingual too: Yebin
spoke English in about 9 lines and Korean in the rest. The server kept the two speakers apart (labels 1 and
2, Yebin never merged with the owner), but the PWA drew every English line on the owner's side as if the
owner had said it, and showed speaker labels only on family lines. So:

- **The two halves are reading languages, not people.** Routing stays by language (§5.1); it is already right
  for a bilingual speaker: Yebin's English reaches her parents in Korean, her Korean reaches the owner in
  English.
- **Every voice line carries its speaker on both halves**, with a colour per speaker; the label is the name
  given on the owner's half (tap to rename), or "Speaker n" in each half's own language. Unknown speakers
  show no label.
- **§5.2's `keepKorean` override and §5.4's "This is me" are dropped.** With labels on every line, the owner's
  Korean simply routes as Korean: the family half shows it as said, the owner's half shows it with an English
  translation (the gloss that was deferred). Not covered: English words inside the owner's Korean stay in
  English on the family half; translating them needs a second translation per line and waits for a dinner
  that shows it matters.
- **§5.3 stays server-side only** (the owner role is informational now; nothing routes by it).
- **Short lines get a speaker** (ears): lines of 0.5–1 s, too short to start or teach a speaker, are matched
  against the known speakers with a stricter threshold (`SHORT_JOIN = 0.65`) before falling back to the
  previous speaker; in the test a third of the lines had no speaker, almost all under 1 s.
- **Korean token cap** (ears): an 8 s Korean line hit the 8 tokens/s cap, was redone on the full window
  (5.2 s) and delayed the next two lines by 3–4.5 s. Real fast Korean needs more tokens than the TTS clips
  did, so the cap becomes 15 tokens/s + 10, and the log says whether a retry was for the cap or a loop.

### 5.1 Default: route by language (unchanged)

`route()` keeps working from the utterance language: family language → family speech → translated to the
owner's language; any owner language → owner speech → translated to Korean. This fails gently, needs no
role, and is what the Soniox and phone-only engines will use.

### 5.2 Override: the owner's Korean

When a final or partial is in Korean (`ko`) **and** comes from the owner (server `role === 'owner'`, or its
speaker key is the one the owner marked "This is me", §5.4), it is the owner's line:

- the family's half shows it **as said**: Korean parts copied exactly, any non-Korean parts translated into
  Korean in place (decision 3);
- the owner's half shows the original.

Data: `Message` gets one optional field `keepKorean: true` (copied by `voiceFields`, so it survives retry,
coalescing and storage; older stored messages simply lack it). The message is `from: 'a'` with target Korean,
so it is one request and one translation, as today. Its tag is `[A→Korean, as said]`, and the session's
system prompt gains one constant rule: "For `as said` lines, copy the Korean exactly, translate only the
parts in other languages into natural Korean, keep the order; if nothing needs translating, return the
line unchanged." The PWA does not branch on Hangul share; the server's language and the prompt decide.

Past messages are never re-routed when a role changes.

### 5.3 Who is the owner (ears)

- Votes: each final piece with language probability ≥ 0.9 and ≥ 2 s votes its language for its cluster.
- The owner is the cluster with the most owner-language votes, once it has ≥ 3 of them and they are at least
  a third of its votes (was: a majority, which an owner who mixes may never reach).
- **Sticky:** once assigned, the owner changes only if another cluster's owner-language votes exceed it by
  3 or more.
- For the owner cluster's pieces, script checks relax: a `ko` decode needs Hangul ≥ 0.3 of the letters
  (was 0.6), and a non-`ko` decode may contain Hangul up to < 0.5 of the letters (was: none). Everyone else
  keeps the strict checks, so family hallucinations stay rejected.

### 5.4 "This is me"

The speaker chip's rename prompt gets a "This is me" choice; the PWA stores that speaker key as the owner's
(alongside speaker names) and routes it per §5.2 even when the server's role disagrees. It is a correction
tap, not enrollment. Choosing it on another chip moves it.

## 6. Mixed speech, summary

- Family Konglish (`오늘 dinner 진짜 delicious 했어요`): Whisper writes the English words in Hangul; the line
  is Korean, routed to the owner and translated whole. Correct as today.
- Owner's English with Korean words: decoded as English with Hangul allowed (§5.3); owner speech → Korean.
- Owner's Korean, or Korean with English words: `ko` + owner → §5.2 "as said".
- Owner's mixed line before the owner is known: routed by language (§5.1); this is the known gap of the
  first minutes, closed by §5.3 or the §5.4 tap.

## 7. Compatibility and deploy order

- The protocol does not change. A v3 PWA works with a v2 ears (role is a hint; `null` means language routing).
- P2's ears changes are invisible to the PWA. P3 ships ears first (owner-only relaxed checks are harmless to
  an older PWA), then the PWA.

## 8. Increments and tests

| | Work | Repo | Exit criteria |
|---|---|---|---|
| P0 | Rate-guard slack | ears | done, `89cffbd` |
| P1 | Spikes (scripts, not product code): trimmed encoder on clips T1; measure Korean/English tokens per second; pick `MIN_CTX_S`; the cause of the `감사합니다.` "short" drop; role and purity on T4 | ears | trimmed text equals full-window text on ≥ 95 % of T1 clips (character error ≤ 5 %); retries < 5 %; encode+decode p50 ≤ 0.5 s. **Fallback** if not met: trimmed encoder for partials only, full window for finals |
| P2 | Trimmed encoder in both lanes, partial cadence and CAM++-once, timing log | ears | server tests; log shows end of speech → final segment p50 ≤ 0.7 s |
| P3 | Owner override: `keepKorean`, prompt rule, sticky owner, owner-only relaxed checks, "This is me" | both | T2 unit tests; T3 unchanged results |
| P4 | Live translator and hand-off, captions on both halves | PWA | unit tests (in-flight cap, latest wins, abort on final/drop/clear, hand-off rules); T3 timing |
| P5 | Next dinner with the timing log | — | §2 targets read from the log and the phone |

P2 and P3 are independent; P4 needs P3's routing for partials. If P5 shows purity problems, the next step is
a stronger embedder (3D-Speaker ERes2NetV2, same interface), as its own increment.

Tests:
- **T1** (P1, ears script): 20 clips of 1–8 s from the 9 macOS Korean voices (Eddy, Flo, Grandma, Grandpa, Reed,
  Rocko, Sandy, Shelley, Yuna) and Samantha, including 2 s prefixes of longer lines and 4 Konglish lines;
  each decoded with the full and the trimmed encoder.
- **T2** (P3, PWA unit tests): the routing table: `ko` + owner role → `keepKorean`; `ko` + "This is me" key →
  `keepKorean`; `ko` + other/null → family speech; owner language + any role → owner speech; role change does
  not move existing messages. Prompt test for the `as said` tag and rule.
- **T3** (`src/listen/ears.live.test.ts`, extended): the dinner clip as today, plus per-line timings from the
  clip builder's known onsets: first live caption, end of speech → first translated text, end of speech →
  final translation done.
- **T4** (P1): 5 Korean voices (Eddy, Flo, Grandpa, Sandy, Yuna) × 4 lines in random order plus Samantha;
  purity = share of each voice's lines under that voice's majority label; also whether Samantha's cluster
  gets `owner`. This is a synthetic smoke test; the real gate is the dinner log.

Not testable synthetically: one person code-switching mid-sentence (no macOS voice speaks both). Spliced
two-voice clips test only transcription completeness, not speaker or routing; the routing is covered by T2
and the dinner log.

## 9. Risks

- Trimmed-encoder hallucinations on short audio: two guards and a full-window retry; P1 measures the retry rate.
- The owner is unknown for the first minutes, so early mixed lines route by language; §5.4 fixes it with a tap.
- A family member wrongly in the owner's cluster would have Korean lines shown untranslated on the owner's
  half until the owner taps "This is me" on his own chip; sticky assignment and the 1/3 rule make this rare,
  and T4 measures it.
- More DeepSeek requests: one live request per key, two in total; finals unaffected.
- Heat: the M3 Air is fanless; partials now cost less GPU than in v2, but P5 watches for slowdowns over a
  full dinner.

## 10. Alternatives considered

- **SenseVoice-Small for the live lane** (spike in the brief): 0.2–0.3 s on the CPU, but weaker Korean,
  poor mixed speech, no Turkish, and no log-probabilities for the guards. Revisit only if the trimmed
  encoder fails P1.
- **Soniox:** low latency, good code-switching, but a paid external service; stays v2's optional engine.
- **Streaming Zipformer (Korean + English):** true streaming, but two models plus language ID, no mixing.
- **Local MT model or local LLM instead of DeepSeek:** DeepSeek's first token is 0.3 s; a local MT model loses
  context and honorifics, and a local LLM would compete with Whisper for the GPU.
- **Voice enrollment for the owner:** declined by the owner (decision 2); §5.4's tap is a correction instead.

## 11. Review resolutions (2026-11-30)

| Reviewer | Finding | Resolution |
|---|---|---|
| design, structural, readiness, comprehension | 1.2 s final target does not add up | Budget in §2; final target 1.8 s; perceived gap closed by the live caption (0.5 s to some translated text) |
| zoom-out, design, readiness | Second engine (SenseVoice) not justified; no interface for it | Dropped; trimmed Whisper for both lanes (§3); SenseVoice in §10 |
| design, zoom-out, comprehension | Unknown role misroutes; role fragile; flips | Language routing stays the default; role only overrides `ko` from the owner; sticky owner; "This is me" tap; no re-routing (§5) |
| readiness | Message model holds one translation | One output per line: `keepKorean` flag, `from: 'a'`, target Korean (§5.2) |
| comprehension, readiness, zoom-out | Gloss undecided, needs a second output | Dropped for v3 (decision 3) (§1) |
| design, zoom-out | Hangul-share branching fragile; relaxed checks weaken guards | No PWA Hangul branching; relaxation only for the owner cluster (§5.2, §5.3) |
| design, readiness, comprehension | Live/final races, split utterances, coalescing | Abort and ignore on final; hand-off only same id, unmerged, same side (§4) |
| design, readiness | No global cap; history mismatch; `max_tokens` breaks streams | Global cap 2; `historyWindow` reused; no `max_tokens` (§4) |
| readiness | Live captions only on the owner's half today | Both halves; pane API change named (§4) |
| zoom-out, design, readiness | Guards over-built, values guessed, retry cost | Two guards; values from P1 measurements; retry rate exit criterion (§3.3, §8) |
| zoom-out | Increment order; spikes bundled with commitments | P1 spikes with exit criteria and a fallback; P2 ships alone; P3 before P4 (§8) |
| readiness, zoom-out, structural | Clips cannot test the targets; purity proxy | Clips named with voices; synthetic limits stated; dinner log is the real gate (§8) |
| structural | Open questions not answered explicitly | §1 table |
| structural, comprehension | `감사합니다.` drop unowned | P1 |
| comprehension | Undefined terms (hello, cluster, role, `tr`) | Terms block at the top |
| design | CAM++ on every partial; CPU and heat | CAM++ once per utterance; heat watched in P5 (§3.1, §9) |
