# Mixed-language lines — concepts brief

Status: agreed direction, 2026-12-04. Follows the first real owner + Yebin conversation (2026-12-03,
`word_list_design.md` §5a). Measured on labelled clips; the design is `mixed_language_design_draft.md` (v2,
after three reviews).

## What happened

The owner and Yebin talked for 7 minutes with `nunchi-ears --record`. The owner's verdict: when Yebin or he
mixed English and Korean, the line was not caught fully. Every piece of audio is decoded in one language, so
the other language's words are lost, rewritten phonetically, or translated by Whisper.

Recording: `~/nunchi-recordings/2026-12-03_205819-e5c4b38c.{wav,jsonl}` (410 s, Yebin's voice: local only).
Utterance numbers (#n) below are from the scratch replay, which re-segments the WAV with the server's VAD;
"live" is what the phone showed. The replay runs the current code (prompt removed, 2026-12-04).

## Evidence, by mix type

### (a) Language switch inside one sentence — Yebin, 299–315 s

What was said (from the partials and the Korean decodes; to be confirmed by her label):
"No, it's not something bad. Not bad, yeah, I'm just like, if I'm you, uh … 무서울 것 같은데? 무섭다기보단
좀 떨릴 것 같다."

- **Live:** six bubbles between 308.6 and 323.1 s: `Not, it's not something there` (wrong),
  `Not bad, yeah, I'm just like if I'm you,` (shown at 319.0 s, ~11 s after she said it), then `털이`,
  `서울 것 같았네`, `섭다기보단`, `좀 떨릴 것 같다`. Everything queued behind it was late too.
- **#64, 8.0 s, cut at MAX_SPEECH.** Language probabilities ko 0.15 / en 0.85.
  - Current final: `If I'm you, if I'm a man who is a big, I'm the most good.` (avg log-prob −1.46).
  - `en` decode on the full window: `If I'm you,` (−1.16). The `ko` decode: `만약에 내가 대쯤이면 나는 사실`
    (−0.59): Whisper translated her English into Korean.
  - The decode hit the token cap, so it was redone on the full 30 s window: 5.8 s in the replay, ~10 s live.
    That single retry caused most of the session's worst delay.
- **The partials were better than the final.** The partials of the same utterance (locked to `en`) showed
  `No, it's not something bad Not bad, yeah, I'm just like, if I'm you, uh,`.
- **The Korean tail was already separate utterances** (#66–#68), because she paused before switching. They
  decode correctly in `ko` on the full 30 s window (`무서울 것 같은데?`, `무섭다기 보던`, `좀 떨릴 것 같다.`), but
  the live trimmed window lost the first syllable (`서울`, `섭다기`). That is a separate onset/window issue.

### (b) Korean words in the owner's English

| # | Said (to confirm) | Current final | Other decode |
|---|---|---|---|
| 60 (275.6–281.4 s) | `side and … 아버님 or 어머님 so they can hear in Korean when I'm talking.` (owner's label) | `…the abonem or abonem…` (−0.58); live: the line was lost (different cuts) | `ko`: `구독과 구독과 좋아요를 눌러주세요.` (−1.17), a YouTube hallucination |
| 43 (198.0–202.6 s) | `Yeah, I can actually. …` (owner: English, as shown) | right | `ko`: `네, I can actually. …` (−0.45): Whisper turned the owner's `Yeah` into `네` |
| 21 (86.3–88.9 s) | `Ah yes I made this one.` (owner: English, as shown) | right | `ko`: `아, 예, 이 제품을 만들었어요.` (−0.95): the English translated |

### (c) English words in Yebin's Korean

`캐칭` (catching, #13), `티벨롭` (develop, #40), `클라우드` / `클로드` (Claude, #28, #29). All decode in `ko` with
the English word in Hangul, at a good log-probability (−0.20 … −0.30). This is how a Korean writes it. The
open question is only whether DeepSeek translates these lines right. The JSONL holds no translations, so the
owner has to say.

Not mixing, but related: the owner's name comes out as `레즈미` / `내즈미` (#20, #41) since the prompt was
removed. Tracked separately (a Korean-only prompt, measured first).

## What the measurements say

1. **A single-language decode cannot hold a mixed line.** `en` writes Korean phonetically or drops it; `ko`
   rewrites English into Korean (`Yeah` → `네` in #43), translates it (#21, #39, #64) or hallucinates (#60).
2. **A mixed line is usually visible from the outside:** far fewer words than its length allows (#64), low
   log-probability, a language probability under 0.8, a decode at the token cap. See the measurements below for
   which signal holds up.
3. **Yebin switches at pauses**, so a sentence often reaches the server as several utterances, each in one
   language. Joining them into "one line" is then a display question, not a recognition one.
4. The v3 design (`voice_v3_design_draft.md` §5.3) planned relaxed script checks for the owner's lines
   (`ko` ≥ 30 % Hangul; Hangul < 50 % in other languages). They were never built; the word list
   replaced them for listed words only.

## Decisions (the owner's answers, 2026-12-04)

1. **All three types** are in scope.
2. **Shown as said, in one line,** with one translation of the whole line.
3. **Latency:** at most ~1 s extra, and only on lines that look mixed. Other lines keep today's speed.
4. **Measured on clips cut from this recording** (~10 sentences), labelled by the owner and Yebin. The audio
   stays on the Mac.
5. **Same-speaker lines may join** into one bubble when the speaker pauses and goes on.
6. **`네` as `Yeah` or `Yes` is fine**, but `네` means different things in context, so the translation must
   not lose that.
7. **A line split by language is shown as one bubble per piece** (after the review): each half then reads the
   whole sentence in its own language. This replaces decision 2 for split lines.
8. **The short-line onset fix comes first** (phase 0), with its ~0.2–0.45 s on short lines, because the lost
   syllables change what Yebin said.

## Goals

- On the labelled clips, a mixed line keeps both languages' words, in order (mixed error rate: characters for
  Hangul, words for Latin, as HiKE does), clearly better than today.
- On the whole 86-utterance replay, single-language lines come out the same and no more lines are dropped.
- Unflagged lines: no added time. Flagged lines: ≤ +1 s median. No 5–10 s full-window retries in the queue.

## Non-goals

- Cloud engines (Deepgram `multi`, Soniox): they already code-switch, and Yebin's voice stays local.
- A code-switching fine-tune of Whisper: later (roadmap), once the cheaper approaches are measured.
- The name spelling (`네즈미`): a separate item. The first-syllable loss on short Korean lines was also meant to
  be separate, but it is what loses the Korean half of Yebin's switch; the draft (§7) proposes a fix for the
  owner to decide.

## Candidate approaches

- **A. Accept a mixed `ko` decode.** Let `script_ok` accept a `ko` hypothesis that keeps English in Latin
  letters. **Dropped:** its only supporting case (#43) was the owner saying `Yeah`, which the `ko` decode
  rewrote as `네`.
- **B. Flag, then split by language.** Flag a line (signals in point 2 above). Only for flagged lines: cut the
  audio at internal dips (VAD probability or energy), detect the language per chunk from one cheap encoder pass,
  merge neighbouring chunks of the same language, decode each run in its language, and join the texts. Risks:
  cuts inside a word, short-chunk hallucinations, the encoder cost per chunk.
- **C. Two decodes, stitched by time.** Decode a flagged line in both languages with word timestamps, keep each
  language's confident words, and merge by time. Most precise, most complex.
- **D. Avoid the full-window retry** for a line already flagged as mixed: the cap is hit because one language
  cannot write the other. Needed by B or C anyway to stay within 1 s.
- **E. The word list for the owner's Korean words.** The owner lists the Korean words he drops into English
  (아버님, 어머님). The translator already gets the list, so it can read `abonem` as 아버님; or nunchi-ears
  replaces a Latin word that sounds like a listed Hangul term's romanisation (`abonem` ≈ `abeonim`).

## Open questions for the draft

1. Joining same-speaker lines (decision 5): up to what gap, and how does one translation of the joined line
   fit the latency goal (translate each piece at once, then replace with the joined translation?)
2. Type (b): when `네` is kept as `Yeah`/`Yes`, does the translation still get the context right, or is the
   Hangul `네` better for DeepSeek?
3. Type (c): did the lines with `캐칭` / `티벨롭` translate correctly? (The owner reads the translations.)
4. ~~Is the density flag enough, or does it need a repeat check too?~~ Answered: repeats are collapsed before
   counting, and a deterministic "unsure at temperature 0" flag is added (finding 7 below).

## Measurement plan

1. Done 2026-12-04: 11 clips (0.5 s margin) in `~/nunchi-recordings/clips-2026-12-03/` (directory 0700,
   files 0600, deleted together with the recording): #64–#68 as one clip, #60, #43, #21, #17, #13, #40, #28,
   #29, #20, #41.
2. The owner and Yebin fill the last column of `labels.tsv` there (clip, start, end, speaker, what nunchi
   showed, what was said). Tried first (Yebin agreed): NotebookLM transcripts of 7 clips, kept in the owner's
   notebook "nunchi mixed-language clips (2026-12-03)". Worse than Whisper on all 3 that finished (it lost
   the English of #64, wrote `분기가` and `티들로`), so the labels are by ear.
3. Done 2026-12-04: `harness.py` (kept next to the clips) re-segments the recording with the server's VAD and
   runs today's final path and candidate B' on every line. B' cuts a line at its internal VAD pauses (≥ 0.15 s;
   pieces of at least 1 s), runs today's `transcribe()` on each piece and joins the texts. Score per clip: the
   mixed error rate (Hangul by character, Latin by word, `[? ]` spans skipped) and the share of `must_have`
   words found.

## Measurements (2026-12-04)

Labels: the owner checked his four clips. #17, #21 and #43 are plain English, exactly as nunchi showed them;
#60 is the one owner line with Korean words. Yebin's seven clips are Claude's guesses from all decodes
(`label_by = claude-guess`); only #64–#68 matters much, and Yebin should check it when she can.

| Clip | Today | B' (split at pauses) | Notes |
|---|---|---|---|
| #64–#68 Yebin's switch | MER 0.62, must 0/4, 2.0 s | MER 0.54, **must 2/4**, 2.6 s | B' recovers `Not bad, yeah, I'm just like if I'm you` and a Korean piece (`만약에 내가 대쯤이면…`). Both lose `무서울` / `떨릴`: the short Korean lines after it lose their first syllable (`서울`, `섭다기`) or vowel (`딸릴`) |
| #60 owner, 아버님 / 어머님 | MER 0.44, must 0/2 | MER 0.50, must 0/2 | No pause around the Korean words, so B' cannot isolate them |
| #17, #21, #43 owner English | MER 0.00 | MER 0.08–1.00 | B' adds hallucinations (`아직도 보여줘`) and drops words |
| Yebin's Konglish (#13, #40, #29) | `캐칭`, `티벨롭`, `클로드` | same or worse | Fine today; #28 writes `클라우드` (cloud) where she probably said Claude |
| Names (#20, #41) | `레즈미`, `내즈미` | `네즈미` once, `내증이` once | Separate item |

1. **Today's final for #64 is not even stable:** three runs gave `If I'm you, if I'm a man who is a big…`,
   `If you're the best person` × 3 and `I'm the one that` (log-prob −0.32). B' gave the same text twice.
2. **B' only helps lines that are already broken.** On clean lines it hurts, so it must run only on flagged
   lines.
3. **The flag that works is text density.** Hangul syllables + 1.4 × Latin words per second of speech: median
   5.5 over the 86 lines. Lines of ≥ 2 s under 2 per second: #64 (0.7), #61 (0.8, `근데..` for 2.6 s; B' finds
   the owner's `It with my voice.` in it) and #55 (1.7, harmless). Log-probability alone misses #64
   (−0.32 in one run). Three flagged lines out of 86, each about +0.3–0.7 s.
4. **Whisper cannot write the owner's 아버님 / 어머님.** `ko` decodes of 1.2 s and 1.8 s windows sliding over #60
   give at best `아 베네미로 아베니믹`, often `구독과 좋아요 부탁드립니다`; `en` gives `abonomora abannim`. The
   language probability does rise there (`ko` 0.60 at 277.1 s). So type (b) is a word-list problem (E), not a
   decoding one.
5. **Type (c) works today.** Konglish in Hangul is what a Korean writes; whether DeepSeek understands it is the
   open question 3.

Measured after the reviews (same day, `spike2.py` and `spike3.py` next to the harness):

6. **The last partial is no substitute for the final.** On #64 the last partial loops (`if I'm the best` ×
   25); on #61 it is `근데`. Dropped.
7. **Density, redefined:** Hangul syllables + Latin vowel groups + digit groups per second of speech, counted
   after collapsing consecutive repeats of 1–6 words. Over the 36 lines of 2 s or more: median 5.1, #64 0.62,
   #61 0.76, next #55 2.80. Every output #64 has given scores under 2.0 (0.62–1.88). The temperature-0 decode
   is unsure (log-prob < −1.0) on #64 alone, a deterministic signal next to the random 0.4 fallback.
8. **The onset loss is the trimmed window.** On 16 short `ko` lines, 8 differ between the 8 s window and the
   full 30 s one. A 16 s minimum window fixes 7 of them (`무서울`, `무섭다기보단`, `떨릴`, `보통`, `대단해`, `할 수
   있으면`, `그러니까 얘가 좀`); 12 s fixes 5; lines already right stay right. The encoder costs about twice the
   8 s window (0.93 s vs 0.47 s on a loaded machine).
9. **Phase 0 gate** (nunchi-ears #2, `scripts/replay_mixed.py`, seeded, all 86 lines, machine still loaded at
   load average 14–20):
   - Lines with 1.5 s of speech or more: identical text.
   - Short lines: 30 of 47 changed. All 7 named Korean lines now match the full window.
   - Against the full 30 s window as reference (no labels for most): the new text matches it on 20 of the 30,
     the old on 3.
     - Most of the rest are short junk, wrong in both runs (`Rockin' Nuts`, `put your new water`).
     - #74 says the same thing in another language (`그렇지` → `Yeah`; full: `That's right`).
   - One possible regression: #85 (0.99 s) went from `Why do you go so?`, which matches the full window, to
     `왜 조금 무서워?`.
   - Cost: median short-final decode 1.02 s → 1.38 s (+0.37 s); encoder 0.45 s → 0.96 s (2.1×). Both are
     within the gate, but to be re-measured on an idle machine.
10. **Phase 1 gate** (nunchi-ears PR #3; three seeds; load average 17–30 throughout):
    - **Quality passes.**
      - Only the two flagged lines change; no line is dropped (0 vs 0).
      - #64 is flagged (capped twice, unsure once) and split the same way under all three seeds:
        `No, it's not something bad. Not bad, yeah. I'm just like, if I'm you...` + `아 만약에 내가 대쯤이면 반을
        살게..`. The Korean piece looks like her own `만약에 내가 너라면 나는 살짝…`, not a translation.
      - With phase 0, the #64–#68 clip has all four key words.
      - #61 (`근데..` today) becomes `It with my voice.` + `It will glow on my voice.`. The second piece is
        unverified; with an 8 s window it reads `But...`.
    - **Latency fails the 1 s budget on this machine.**
      - Split minus today's path, timed alternately in one process: #61 +2.3 to +4.6 s, #64 −0.3 to +3.2 s.
      - #64's old path is itself unstable: 2.4 s, or 5.5 s with the full-window retry.
      - Most of the cost is encoder passes, 3 per split line. A piece under 1.5 s of speech gets the 16 s
        window, about 0.9 s per encode here. Giving pieces the 8 s window cuts #61 from 3.6 s to 2.4 s and
        keeps #64's text.
      - An idle machine should roughly halve all of this; not measured.
    - **Resolved (owner, 2026-12-04): pieces on the 8 s window, then merge** (PR #3, `1e8758a`).
      - Same alternating timing: #61 +1.22 s, #64 +1.71 s.
      - Pieces identical under three seeds; #61 is now `It with my voice.` + `But...`.
      - Still over 1 s on a loaded machine; the held-out dinner will show the real cost.
