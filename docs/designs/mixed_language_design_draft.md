# Mixed-language lines — design draft

Status: draft v2, 2026-12-04, after three reviews (zoom-out, design, implementation readiness; §12). Built on
`mixed_language_concepts_brief.md` (evidence and measurements from the 2026-12-03 recording). Repos: nunchi-ears
(§1–§4, §7) and nunchi (§5). The owner's decisions on the review (2026-12-04): a split line is shown as one
bubble per language piece (§4), and the short-line window fix comes first, as phase 0 (§7, §10).

## 0. Summary

| # | Change | Where | Mix type | Cost |
|---|---|---|---|---|
| 1 | Flag a final that came out broken: no valid text, capped, unsure at temperature 0, or far too little text | ears `asr.py`, `filters.py` | (a) | none |
| 2 | Split a flagged line at its 1–2 longest internal pauses; decode each piece in its own language | ears `vad.py`, `asr.py` | (a) | about one more decode per piece, flagged lines only (2 of 86) |
| 3 | An accepted split replaces the 30 s full-window retry | ears `asr.py` | (a) | saves 5–10 s on #64 |
| 4 | Show a split line as one bubble per language piece | ears `pipeline.py` | (a) | none; two bubbles instead of one |
| 5 | The owner lists his Korean words; a prompt sentence only if the list alone fails | nunchi `core/prompt.ts` | (b) | none |
| 7 | 16 s minimum encoder window for short lines, so Korean onsets survive (phase 0) | ears `asr.py` | (a), all short Korean | ~0.2–0.45 s on short lines, accepted by the owner |

Not changed: Yebin's Konglish in Hangul (type c) is right today. `script_ok` stays: accepting mixed-script `ko`
decodes was dropped because Whisper's `ko` decode rewrites English (`Yeah` → `네`). Using the last partial for a
flagged final was measured and dropped: on #64 it loops (`if I'm the best` × 25) and on #61 it gives `근데`.
Joining a speaker's separate lines into one bubble is left for after the next recorded dinner (§11).

## 1. The flag (ears, `asr.py`)

A line is **flagged** when it has at least `FLAG_MIN_S = 2.0` s of speech, it is a whole utterance (not a
diarizer turn piece, phase 1), and any of these holds for its first transcript:

- **No text:** both candidates failed `script_ok` (`hypothesis is None`), the typical result for a mixed line.
- **Capped:** the decode is still at the token cap after the repeat cut (`Hypothesis.capped`).
- **Unsure:** the temperature-0 decode of the chosen language was unsure (`avg_logprob < -1.0` or
  `compression_ratio > 2.4`), the condition `decode_with_fallback` already computes. It is deterministic, unlike
  the 0.4 retry that follows it. Of the 36 lines of 2 s or more, only #64 is unsure.
- **Too little text:** `density(text, speech_seconds) < FLAG_DENSITY = 2.0` for a `ko` or Latin-script
  language (other scripts are not density-flagged).

`density(text: str, seconds: float) -> float` in `filters.py`:

- First collapse consecutive repeats of a run of 1–6 words, compared without case or punctuation:
  `If you're the best person` × 3 counts once.
- Count Hangul syllables (`_SYLLABLE`), vowel groups in Latin words (`[aeiouyıöüâîû]+`, so Turkish and English
  both count roughly by syllable) and digit groups (one each).
- Divide by `seconds`.

Measured on the 36 lines of 2 s or more: median 5.1; #64 0.62 and #61 0.76; the next line is #55 at 2.80. The
four outputs #64 has given are 0.62, 0.88, 1.38 and 1.88, all under 2.0; the 1.88 one is also unsure.

The flag is evaluated on the first transcript **before** the hallucination guard, so a mixed line is not dropped
as `script`, `rate` or `loop` before it can be split.

## 2. Split at pauses (ears)

**Speech runs come from the segmenter.** `Segmenter` records each run of speech windows inside an utterance.
`Utterance` gets `speech_runs: tuple[tuple[float, float], ...] = ()`, in seconds from the start of `audio`. The
run list starts empty in `_start()` (also called at the forced 8 s cut) and is copied as a tuple in
`_utterance()`, so a `Speculated` event carries the runs seen so far.

**Pieces.** The gaps between runs are the pauses. Take the gaps of at least `SPLIT_PAUSE_S = 0.15` s, keep the
two longest, and cut at the middle of each: at most 3 pieces. A piece with less than `SPLIT_MIN_PIECE_S = 1.0`
s of audio joins its neighbour. With fewer than 2 pieces left, there is no split. A piece's speech seconds are
the span from its first run's start to its last run's end, the same measure as `Utterance.speech_seconds`
(first to last speech window, pauses included); this value drives its token cap, its dual decode under 1 s,
its window (§7), the guard, and §4.

**Decode.** Each piece gets one trimmed encoder pass on the 8 s window (even a short piece; see §7), language detection, both candidates when unsure, the token
cap and the temperature fallback; never a full-window retry. Each piece then goes through the hallucination
guard, and its text is stripped. Before each piece, `abandon()` is checked; the pipeline passes "this final
job was cancelled", so a speculative final that speech resumed does not keep the GPU busy.

**Accepting the split** depends on why the line was flagged:

| Flagged for | Split accepted when |
|---|---|
| no text, capped or unsure | at least one piece survives the guard |
| too little text only | a surviving piece's language differs from the first transcript's |

Otherwise the first transcript stands: still capped → today's full-window retry; no text → dropped as today.
Accepting by density was the first draft's rule; every review showed it backwards: a capped or repeating text
always has more text than an honest split, and a split that invents words gains density.

**Where it lives.** The policy stays in `asr.py`. A new `transcribe_line(asr, audio, speech_seconds, languages,
prior, terms, speech_runs=(), abandon=lambda: False) -> list[Piece]` runs trimmed decode → flag → split →
retry. `Piece = (transcript: Transcript, speech_seconds: float, offset: float)`. Without a split it returns one
piece. `transcribe()` keeps its signature, its 3-field `Transcript` and its tests: it is `transcribe_line()`
with no runs. The pipeline's final path calls `transcribe_line()` and passes the utterance's runs for a whole
utterance, and `()` for diarizer turn pieces.

**Measured** (spike harness, one run each, on a machine loaded by other processes):

| Line | Today | Split |
|---|---|---|
| #64 Yebin, 8 s | varies by run: `If I'm you, if I'm a man who is a big…`, `If you're the best person` × 3, `I'm the one that`; plus 5.8 s when capped | `Not, it's not something there. I'm not bad, yeah, I'm just like if I'm you` + `만약에 내가 대쯤이면…` (the same in two runs) |
| #61, 2.6 s | `근데..` | `It with my voice. But...` (the owner's lost line) |
| clean lines | right | worse (invented `아직도 보여줘`, dropped words): **only flagged lines are split** |

The Korean piece of #64 may be Whisper translating her `if I'm you`; Yebin's label will tell.

## 3. The full-window retry (ears)

Order inside `transcribe_line()`: trimmed decode → flag → split → full-window retry. The retry runs only when
the first transcript is capped and no split was accepted, so:

- a capped mixed line with pauses (#64) is split instead of paying 5.8–10 s;
- a capped line with no pauses, or one under 2 s, is retried exactly as today (`RETRY_MIN_S = 1.0`);
- split pieces are never retried.

`Transcript.retried` keeps its meaning (the full window ran).

## 4. How a split line is shown: one bubble per piece

A segment carries one `language`, and the PWA routes by it (`router.ts`): the family language goes to the
family's half as said and to the owner's half translated; anything else goes the other way.

**Chosen (owner, 2026-12-04): one segment per piece.** Each surviving piece becomes its own final segment, as
the diarizer turn split already does: the first keeps the utterance's id, the rest get new ids. Each has its own
language and its own speaker vote (`record_language` as usual, on the piece's speech seconds).
- Each half reads the whole sentence in its own language: the owner reads Yebin's English as said and her
  Korean translated; the family reads her Korean as said and her English translated.
- On screen: two or three bubbles in a row with the same speaker label, instead of one.
- No routing rule and no voting question; nothing changes in the PWA. Two pieces in the same language still
  arrive while the first waits to be translated, so `coalesce()` may join them as it does today.

This replaces decision 2 of the brief ("one line, one translation") for split lines only: the owner preferred
every half reading everything in its own language over one bubble.

Rejected: **one line**, its language chosen by the speaker (Yebin → Korean, the owner → his language). One
bubble, but the family's half would show Yebin's 6 s of English untranslated.

## 5. The owner's Korean words (nunchi, type b)

Whisper cannot write the owner's 아버님 / 어머님 (§ measurements in the brief: tight `ko` windows give
`아 베네미로 아베니믹` or `구독과 좋아요`). The fix belongs in the translation, which already gets the word list.

1. The owner adds `아버님` and `어머님` to Words and names.
2. He checks in the app, by typing the line as ears wrote it (`…the abonem or abonem so they can hear in
   Korean…`), whether the translation now says 아버님/어머님. The existing list rule may already be enough.
3. Only if it is not: append one generic sentence at the end of the word-list paragraph in `wordList()`
   (after "…translated normally."): *"Speech recognition may write a listed word phonetically in another
   script; read it as the listed word."* Then check a few of his ordinary English lines for false hits (a
   Latin word read as `네즈미`).

#60 was also lost live (the live cut differed from the replay); its drop reason was not logged. The next
recording will show whether that repeats.

## 6. (removed: joining lines; see §11)

## 7. Short lines: a 16 s minimum window (phase 0)

The Korean half of Yebin's switch (#66–#68) was lost to a different problem: on the trimmed 8 s window, short
Korean lines lose their first syllable or a vowel (`서울` for `무서울`, `섭다기보단`, `딸릴`). Measured on 16 short
`ko` lines with `MIN_CTX_S` at 8, 12, 16, 20 and 30 s:

- 8 of the 16 differ from the 30 s window; a 16 s minimum fixes 7 of them (`보통 사람들은`, `그러니까 얘가 좀`,
  `대단해`, `무서울 것 같았네`, `무섭다기보단`, `좀 떨릴 것 같다`, `할 수 있으면`); 12 s fixes 5.
- The 8 lines that were already right stay right.
- Encoder cost (loaded machine, median of 10): 8 s 0.47 s, 12 s 0.67 s, 16 s 0.93 s, 30 s 2.39 s. On an idle
  M3 everything is roughly half; the ratio stays: 16 s costs about twice the 8 s window.

**Change.** `WhisperASR.encode()` gets `min_s: float = MIN_CTX_S`, passed on to `window_frames()`. The final
path passes `SHORT_MIN_CTX_S = 16.0` when the line (or split piece) has less than `SHORT_WINDOW_S = 1.5` s of
speech, about half of all lines. Longer lines keep 8 s; partials keep 8 s (they are replaced by the final, and
speed matters more there).

**Cost.** Roughly 0.2–0.45 s more on short lines. This goes against the brief's "other lines keep today's
speed"; the owner accepted it (2026-12-04) because the lost syllables change what Yebin said. Phase 0 measures
it on an idle machine before shipping (§10).

The flag (§1) needs 2 s of speech, so no flagged line is short. Split pieces can be short, but they keep the
8 s window: on 16 s, two piece passes made a split line cost 2.3–4.6 s more (brief, finding 10).

## 8. Tests and the replay gate

**Unit tests (ears).**
- Segmenter: runs recorded, reset at the forced cut, snapshot in `Speculated`.
- `density()`: `I'm the one that` over 8 s ≈ 0.62; `근데..` over 2.62 s ≈ 0.76; a repeated run counts once;
  Turkish vowel groups; digits.
- Pieces: two longest gaps, merge of a short first or last piece, no gaps → no split, piece speech seconds.
- `transcribe_line()` with a fake ASR whose output depends on the audio length:
  - each flag reason, and the flag runs before the guard;
  - the acceptance table;
  - a capped line with a split gets no retry; a capped 1–2 s line, or one with no pauses, still does;
  - a `None` first transcript is flagged; when every piece is dropped, the first transcript stands;
  - `abandon()` stops between pieces.
- Pipeline: a split line emits one segment per piece, the first with the utterance's id; turn pieces never split.
  The `final …` log line keeps its format; the split adds its own `split x3 (en, en, ko)` line.

**Unit test (nunchi), only if §5 step 3 happens.** Terms `아버님` → the prompt ends with the sentence verbatim.

**Replay gate** — `scripts/replay_mixed.py <wav> <labels.tsv> [--all]` in nunchi-ears.
- It calls the shipped `Segmenter` and final path (no audio in the repo): written in phase 0 around
  `transcribe()`, switched to `transcribe_line()` in phase 1.
- `mx.random.seed(n)` before each line n, so the 0.4 fallback samples the same way in both runs.
- The baseline is the same script at the pre-change commit, saved as JSON outside the repo.
- Pass:
  - unflagged lines give the same text as the baseline;
  - no more dropped lines than the baseline;
  - #64 is flagged and split in three seeded runs out of three, with at least the two English `must_have`
    words, and no full-window retry;
  - added decode time on flagged lines (split total minus the baseline's total for that line) has a median of
    at most 1 s;
  - with phase 0 in place, the #64–#68 clip also finds `무서울` and `떨릴`, so all four `must_have` words.

**Phase 0 gate** (before phase 1, same script with `--all`):
- the 16 short `ko` lines: the 7 named in §7 come out as on the full window, and no line that was right
  changes;
- every line with 1.5 s of speech or more (untouched by design): the same text as the baseline;
- encoder time on an idle machine, median of 10 per window: 16 s at most 2.2 × the 8 s window, and the median
  added time per short line at most 0.45 s.

**Held-out check:** the next dinner with `--record`. Pass: flagged lines are at most 5 % of lines of 2 s or
more, and the owner reads each flagged line and its split.

## 9. Risks

- **Thresholds from one recording** (36 lines of 2 s or more, 2 flagged). The held-out dinner, with the parents'
  slower speech, is the real test.
- **A piece can be decoded in the wrong language.** A 1 s piece is the weakest language signal: the `ko` piece
  of #64 may be a translation. As its own segment it lands on the other half as said.
- **Yebin's labels are Claude's guesses** until she checks #64–#68.

## 10. Phases

| Phase | What | Repo | Done when |
|---|---|---|---|
| 0 | Short-line window (§7) | nunchi-ears | phase 0 gate (§8); one commit |
| 1 | Flag, speech runs, split, retry order, one segment per piece (§1–§4) | nunchi-ears | unit tests and the replay gate (§8) |
| 2 | The owner's Korean words (§5): he adds them and checks; the prompt sentence only if needed | nunchi | his check in the app |
| — | Held-out check: the next dinner with `--record` (§8) | — | the owner reads every flagged line |

Each phase restarts the owner's nunchi-ears server to take effect.

Status 2026-12-04: phase 0 is merged (nunchi-ears #2) and passed its gate on the recording, except that the
timing was measured on a loaded machine and one short line (#85) changed language; see the brief, finding 9.
Phase 1 is merged (nunchi-ears #3, split pieces on the 8 s window). Its quality gate passed; a split line
still costs +1.2 to +1.7 s on the loaded machine, over the 1 s budget, which the owner accepted for now
(brief, finding 10). Next: phase 2 (§5), then the held-out dinner.

Status 2026-12-21: both next steps have a command. Phase 2: `DEEPSEEK_API_KEY=… npm run test:live` checks whether the
word list alone turns `abonem` into 아버님, and that ordinary English stays free of listed words; the prompt sentence
(§5 step 3) is added only if that fails. Held-out dinner: with `--record`, nunchi-ears now writes every line's flag,
split and drop reason, and `scripts/bench.py review` prints the pass rule of §8 with the lines to read. This also
answers why a line like #60 is lost, if it happens again.

## 11. Not in this design

- Joining a speaker's separate lines (Yebin's Korean tail came 2.6 s after her English, as its own utterances)
  into one bubble. Decide after the next recorded dinner. The PWA cannot time it (segments carry no times, and
  arrival includes queue waits), so ears would mark it (`continues: <id>`).
- Names (`레즈미` / `내즈미` for `네즈미`).
- Diarizer turn pieces are not split in phase 1.

## 12. Review log (2026-12-04)

| Finding (reviewer) | Resolution |
|---|---|
| Keep-the-better-text by density is backwards for capped and repeating lines (all three) | Accept by flag reason (§2) |
| The flag runs after the guard, so mixed lines are dropped as `script` first (design, readiness) | Flag before the guard; `None` is flagged (§1) |
| The retry moved into the pipeline leaks asr internals; capped 1–2 s lines lose the retry (design, readiness) | Policy stays in `asr.py` in `transcribe_line()`; `transcribe()` unchanged (§2, §3) |
| §4's routing rule: one misdetected piece reroutes the owner's line; English unread on the family half (design, zoom-out) | One segment per piece, chosen by the owner (§4) |
| Cost unbounded: up to 8 pieces, each a full 8 s encoder pass; split runs inside cancelled speculative finals (design, zoom-out) | Two longest pauses, at most 3 pieces; `abandon()` between pieces (§2) |
| Piece speech seconds undefined (design, readiness) | Segmenter records speech runs; piece speech = runs inside (§2) |
| Density undefined for Turkish, digits, other scripts; Repeat rule ad hoc (readiness, zoom-out) | Vowel groups, digits, ko/Latin only; repeats collapsed before counting (§1) |
| Flag computed on random fallback output (zoom-out) | Temperature-0 "unsure" added as a deterministic signal (§1) |
| Threshold over-fitted, gate tests on the same recording (zoom-out) | Next dinner is the held-out check with a stated pass rule (§8) |
| The Korean half of #64 is lost to the onset problem, so the gate passes without it (zoom-out, blocker) | Measured: a 16 s window fixes 7 of 8 short lines; the owner made it phase 0 (§7, §10); the gate now needs all four words of #64–#68 (§8) |
| The replay gate tests the spike, not shipped code; not deterministic (readiness) | Script calls shipped code, seeds per line, baseline JSON (§8) |
| Last partial as the cheaper alternative (zoom-out) | Measured and dropped (§0) |
| Speaker votes for split lines (design, readiness) | One vote per piece segment, as for any segment (§4) |
| Prompt sentence hard-codes Korean; may not be needed; false hits (zoom-out, design) | Check the list alone first; generic sentence appended at the end; check false hits (§5) |
| §6 joining was not a design (zoom-out) | Removed to §11 |
| Pauses mapped onto turn pieces is untested plumbing (zoom-out) | Turn pieces are not split in phase 1 (§1, §11) |
