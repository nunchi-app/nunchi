# TinyASR in Nunchi Listen

**Author** Necmi Kural · **Proposed** 2027-01-01 · [Scope](concepts_brief.md) · [Phase A results](phase_a_results.md) · [Prior evaluation](../tinyasr_evaluation.md)

## Overview

Start with a local comparison on a recording. If the results warrant a phone trial,
offer **Settings → Listening → On this device (TinyASR, experimental)**. The phone
would recognize speech, then send text through the existing translator. The paired
computer remains useful for speaker names, voice memory, recording and the room relay.

## The problem

Today Listen requires a Mac or a separate speech account. Removing that setup is useful
only if both readers can follow the conversation. Nunchi routes by spoken language.
For a Korean guest and an owner who speaks Turkish and English, mistaking “네” for
English can hide the translation from the owner. Confusing Turkish with English hits
the same side but can still change meaning. Measure both errors.

## Goals

1. Compare Whisper and TinyASR on the same privately labelled turns before changing
   Listen. Include noise, missed replies, names, pauses and language switches.
2. Let someone prepare the selected languages once, then start from the microphone
   without audio uploads, a speech account or a second computer.
3. Keep a one-hour conversation usable on a real phone. Report caption, transcript
   and translation delays separately. Keep typed replies available after any failure.

## Non-goals

The prototype will not identify speakers, save audio, translate offline, replace
Whisper, or promise general Windows support. Two phones still require the Ears relay.
Existing speech engines and the user's selected provider keep their current behavior.

## What a successful session looks like

| Starting point | Action | Expected result |
| --- | --- | --- |
| A translation provider is configured | Choose Korean for the guest and Turkish for the owner | See the download size, privacy notice and limits before accepting. Cancel leaves the microphone off. |
| Packs are ready | Tap Listen and say “Çay ister misin?” | The guest sees a Korean translation. The owner sees the Turkish source. No speaker name appears. |
| The guest answers “네” | Speech ends in under a second | A confident Korean result gives the owner one translated reply. An uncertain reply must never silently inherit Turkish. |
| A call interrupts the session | Return and tap Resume | The old draft is gone. A new turn starts without repeating any final. |

The examples describe intended behavior. Neither the phone engine nor the proposed
benchmark option exists yet.

## Technical plan

### 1. Compare before building the UI

Use Nunchi `176ce74` and nunchi-ears `ffa2a28` as the starting points. First build the
pinned upstream Rust runtime with its C API on one Mac. Link its static library
into a local shared library for Python's standard `ctypes` loader. Verify session
creation, language detection, context, streaming and cleanup on synthetic audio.
Keep this optional artifact out of Git. Do not load it on the normal Whisper path.

Feed identical mono clips in separate real-time runs through the shipped Ears
pipeline and a standalone TinyASR adapter. Use the same 100 ms input cadence, language
order and terms. Measure startup separately. Each engine chooses its own boundaries.
This compares two listening paths, including segmentation. To isolate a bad result,
repeat just that labelled turn with its language fixed. Never mix these diagnostic
runs or file-mode second passes into the streaming score.

### 2. Prepare a phone

The owner chooses the experimental engine, checks **I speak** and reviews the guest
language. Show the exact missing download size from the release manifest. The earlier
estimates are about 72 MiB for KO/TR and 104 MiB for KO/TR/EN plus runtime assets.
Explain that audio stays in memory, drafts and finals can go to the translation
provider with context, and a connected second phone can receive displayed text.
Conversation history follows existing storage settings. Hide table size, speaker
controls and speech credentials. Preserve their saved values.

**Download → Ready → Save → tap microphone** keeps downloads outside microphone
capture. Offer progress, Cancel, Retry and Remove downloaded models. Reject unsupported
selections explicitly. Keep typing available during recovery. Check availability
again before starting. If the cache was evicted, return to preparation, then require
a fresh tap for microphone permission. A warm model cache alone cannot launch an
offline PWA. Keep the existing translation failure and retry behavior.

Package the worker and single-thread SIMD WebAssembly with the app using relative
URLs. Generate a small release manifest from a pinned upstream revision. For each
selected code and helper choose the highest compatible version at or below the
runtime version, retaining the first entry on ties. Deduplicate files. Pin HTTPS
locations, compressed sizes, unpacked limits and SHA-256 digests. Test cross-origin
fetch, redirects and compression on Pages before offering the download. Check
distribution notices. Never load executable code from the model host.

Cache verified compressed assets by digest in a dedicated Cache Storage namespace.
Check integrity again before bounded decompression. Mark a set ready only when all
required files validate. Cancel removes incomplete entries. Remove affects only this
feature's cache after stopping Listen. First test the built worker under production
CSP. If required, allow only `'wasm-unsafe-eval'` alongside same-origin scripts.
Keep the existing connection policy and exclude generic eval, blob workers and threads.

### 3. One turn on a shared phone

```text
microphone → existing capture → TinyASR ListenEngine → local worker
  worker   → 16 kHz mono → speech boundaries → language decision → one decoder
                               ↓ uncertain at end          ↑
                         owner chooses language → replay once
  approved text → segment → language router → two panes
                           ↳ live translator for drafts, serial queue for finals
```

- Read the actual sample rate. Capture can leave 44.1 kHz intact. Resample such input
  continuously, preserving filter state and fractional position. Convert Int16 to
  float by dividing by 32768. A missing tested conversion path blocks that device.
- Run speech detection independently of the selected decoder. Verify the pinned
  WASM build exposes Silero decisions or add a narrow export in the build. Start
  with 300 ms of lookback, 600 ms of silence to close and an 8 s hard limit including
  lookback. Split continued speech without replaying the same samples into two
  finals. Treat end-of-utterance predictions as hints. Measure lost short replies.
- Restrict TinyLID to the deduplicated guest-first list from `allowedLanguages`.
  Bypass it for one code. Check on speech at 0.4, 1, 2 and 5 seconds and at the end,
  even for shorter answers. Calibrate confidence by duration on development audio.
  Until a duration has a validated threshold, treat it as uncertain. Never inherit
  the last speaker's language. Do not emit uncertain text to the app.
- Keep one loaded ASR pack at first. Load another from cache on a switch. Set
  validated Words and names before feeding speech. On confirmation, replay the
  buffered prefix and continue with each new sample once. Keep speech at pauses
  separate. Measure missed words and routing errors on switches
  without a pause separately from changes between turns.
- Use one key per turn and an internal revision per decode. On language change,
  drop the old draft before replay with the same key. Ignore obsolete callbacks.
  Append committed words, replace the open tail, honor word joins and whole-text
  replacement. A committed word never closes a bubble. Flush once at the boundary.
  Emit one nonempty final or drop the draft. Use null speaker and role.
- If still unsure at the boundary, clear any draft. Offer **Which language?** with
  enabled languages and **Dismiss** on the owner's half. Keep only that turn in
  worker RAM, at most 128,000 floats (500 KiB), for up to **5 seconds** after the
  boundary. The first valid choice locks the code and triggers one local replay.
  Release audio on completion, timeout, dismissal, new speech, page hide, settings
  change or stop, whichever comes first. Expiry also cancels a late decode. Show
  “Please repeat” if unresolved. Never persist PCM or log transcripts. A fresh turn
  cannot accept a stale tap. Test the time limit with slower readers.
- Enforce the deadline on the main thread using the captured boundary time.
  Check elapsed time before accepting or translating a result. On expiry or
  dismissal invalidate the request and terminate a blocked worker. Require a fresh
  start if terminated. Between bounded replay chunks, process incoming speech
  before releasing a result. Discard a replay overtaken by new speech. Browser
  suspension may delay reclamation. The deadline bounds use of audio and cannot
  guarantee physical erasure at an exact instant.
- Feed only confirmed drafts into the existing live translator. Its drop path
  aborts outstanding work. A provider may already have received earlier drafts.
  Measure calls per minute. Do not seed a new language with an old translation.

A worker load error, invalid response, missing pack, stall or unbounded backlog must
end capture. Cap outstanding input at one second using acknowledgements. On overflow
stop with a local error. Start with a 10 s initialization timeout and a 2 s stall
timeout while feeding. Invalidate the session, clear drafts and pending choices,
terminate the worker and release the microphone. No socket retries or automatic
cloud fallback. Resume only on a fresh gesture. Recheck limits on hardware.

### 4. Later Ears experiments

Keep the phone's Ears option and pairing QR. On a supported computer the proposed
`nunchi-ears --engine tinyasr` would run recognition there. Audio then travels to
the paired computer through the existing tunnel. Keep protocol v1, speaker splitting,
CAM++, recording consent, voice memory and room relay independent of the decoder.
No manual-choice event crosses v1. Count unresolved native turns as drops.

Keep Whisper as the Apple Silicon default. For a separate hybrid experiment, TinyASR
may supply drafts and Whisper alone decides final pieces, speaker splits and drops.
Compare GPU time, language corrections, request count and visible delay with ordinary
Whisper. A CPU build must pass platform checks before users see install instructions.

## Alternatives considered

| Alternative | What it buys | Why we are deferring it |
| --- | --- | --- |
| Replace Whisper on day one | One runtime on the Mac | The dinner baseline and English regressions would be harder to check. Keep both paths selectable during evaluation. |
| Keep every decoder active | Less waiting after language changes | Three packs may use about 360 MiB before other allocations. Try two warm packs only if measured switching cost warrants it. |
| Translate the first guess | Earlier drafts | Cancellation cannot undo a disclosure or a charge. Measure the wait for confidence, including the manual path. |
| Discard every uncertain answer immediately | No pending audio or controls | The table would have to repeat short answers. A brief local language choice can recover one turn. Count timeouts and ask again on expiry. |
| Start with CPU or hybrid Ears | Existing speaker features | Both need a computer. The benchmark can test the runtime before committing to packaging. |

## Privacy and recovery

Keep the experimental option off unless selected. Never download packs for existing
users on upgrade. If a release must withdraw the engine, map the saved TinyASR choice
to Off, keep the model removal action and preserve other settings. Switching speech
engines must not erase conversation history. The existing confirmation still applies
when changing the two display languages.

### Release checks

Check the upstream runtime and model links in the [evaluation](../tinyasr_evaluation.md#upstream-references)
when pinning a build. Record the library revision, per-file version, digest, size
and applicable license with the release. Browser and native builds must agree on
the candidate languages and replay the same synthetic event fixtures.

## Detailed Implementation Plan

These are proposed changes. Each delivery can stop independently. Use
`nunchi-ears` for A and D, `nunchi` for B and C. No model or recording belongs in Git.

### A. Local comparison on Apple Silicon

1. **Prove the scorer first.** Extend `scripts/bench_score.py` and
   `tests/test_bench_score.py`. Append optional `language` to the labels TSV and
   `first_partial` to each JSON line. Keep old fields and readers. Missing evidence
   is unavailable. Cover old files, missed turns, split lines, a merged reply,
   ambiguous overlap, hallucinated speech and unpaced output with synthetic fixtures.
2. **Add a local runner.** Create `src/nunchi_ears/tinyasr.py` for the optional
   binding and `scripts/build_tinyasr.sh` for the pinned build. Load only a trusted
   local path. Declare C signatures, copy returned JSON before the next call,
   validate events and free handles on all exits. Keep each session on one worker.
   Add `tests/test_tinyasr.py` with a fake library and a separate real-model smoke test.
3. **Wire the existing harness.** In `scripts/bench.py` and `scripts/bench_engines.py`
   branch explicitly for local `tinyasr` before cloud dispatch. Reuse Clip, paced
   feed, exclusive 0600 output and partial-run error reporting. Use soxr for other
   sample rates. Keep `ears` unchanged as the baseline. Capture the first nonempty
   partial per segment before trace conversion discards it. Shift all timestamps
   into WAV seconds, including partials for a nonzero `--from`. Keep `--fast`
   Ears-only. Test both local paths without keys, cloud consent rejection, pacing,
   offsets, broken streams and output protection in `tests/test_bench.py`.
4. **Replay and decide.** Document the pinned setup and the following proposed
   commands in the Ears `README.md`. Use a fresh private directory outside the repo
   and a consented mono 16-bit WAV containing all 300 seconds. Preload models.
   Disable network during replay. No translation service is needed. The commands
   below illustrate calibration only. Repeat across multiple clips for coverage.

```sh
uv run python scripts/bench.py run "$WAV" --from 0 --to 300 --languages ko,tr,en --engine ears --out "$OUT/ears.json"
uv run python scripts/bench.py labels "$OUT/ears.json" --out "$OUT/labels.tsv"
# Listen to the full clip. Correct times and words, add misses and supply language labels.
uv run python scripts/bench.py run "$WAV" --from 0 --to 300 --languages ko,tr,en --engine tinyasr --out "$OUT/tiny.json"
uv run python scripts/bench.py score "$OUT/labels.tsv" "$OUT/ears.json" "$OUT/tiny.json"
```

**Comparison rules.** Use disjoint calibration and held-out recordings. For the
held-out set, create the TSV from audio alone before seeing either engine's
transcript or timings. Include start, end, speaker, said, must_have and language.
Have another listener check uncertain words and boundaries. Freeze the labels,
then run both engines and score without the labels command. Include silence, overlapping voices,
KO/TR, KO/EN, three-language changes, mixed phrases and replies under one second.
Repeat the short-answer sequence in the evaluation with each speaker order.
Test an English question followed by “네” at 100, 300, 500 and 700 ms gaps.
Require two correctly routed finals and one final for a same-language hesitation
below 600 ms. If either fails, test tentative boundaries at short pauses with
different confident languages on each side. Recheck false splits before advancing.
Record clip fingerprint, bounds, terms, language order, revisions, model digests,
hardware, threads, pacing and mode locally. Reject incomplete or mismatched runs.

Retain stretch-level mixed error and must-have counts. For per-turn metrics, assign
each final to the reference with greatest positive time overlap. Join split finals
in time order. Flag ties and multi-turn merges for manual adjudication before scoring.
Count unmatched outputs separately. Missing turns are failures, including unresolved
language. Report mixed and genuinely overlapping speech separately with counts.
For each single-language turn require every assigned piece to match the reference
language. Compare the guest-versus-owner side separately. Count a short answer only
if its meaning survives on the intended side. Exclude manual rescues from automatic
success. Report raw counts and rates per language, including missing outputs.

Add optional `score --review FILE` in `scripts/bench.py`. Use a private TSV
keyed by the digests of both run and label files and the reference row number.
Record assigned output line numbers and a bilingual listener's yes/no meaning
verdict. Number data rows from one, excluding headers. An empty assignment means
a miss. Require review for every short answer and ambiguous match before a pass.
Reject duplicates, stale digests and out-of-range rows. A merged line cannot earn
credit on both sides. Test a reversed meaning despite a matching language and a
merge spanning opposite sides. Without review, show provisional scores only.

**Proposed thresholds, all unmeasured.** Each language must independently exceed
97% automatic language accuracy and 95% short-answer success. For each language,
the fraction of all labelled turns sent to the wrong side must not exceed
Whisper's. Count misses in each applicable denominator.
Require at least 100 held-out turns per language including 30 short answers
each before calling the result conclusive. Report Korean character and Turkish and
English word error rates including deletions. Investigate any increase above two
percentage points for Korean or Turkish and every meaning-changing English error.
Hold expansion for unresolved regressions, new false names or lower required-term
recall. Small samples justify a lab prototype only. A routing failure sends work
back to calibration before any user trial.

### B. Isolated browser prototype

1. Create `scripts/build-tinyasr.sh` and `src/listen/tinyasr-models.ts`. Build
   pinned WASM, generate the verified manifest and stage assets under
   `public/tinyasr/` during the experimental build. Exclude generated binaries in
   `.gitignore`. Wire preparation into `package.json` and
   `.github/workflows/deploy.yml` only when releasing. Keep ordinary tests offline.
   Use `tinyasr-models.test.ts` beside the module for incompatible versions,
   duplicate packs, truncated downloads, size limits, digest mismatch and eviction.
2. Create `src/listen/tinyasr.worker.ts` and `src/listen/tinyasr.ts` for the
   decoder and ListenEngine adapter. Use existing `capture.ts` as input. Keep
   resampling local to this engine. Define a closed message set for initialization,
   frames, acknowledgements, selection, dismissal and results. Validate session,
   key, revision, event kind, language, bounds and text before forwarding.
   Extend `src/listen/types.ts` with a terminal local failure, a pending-choice
   notification and an optional choice method independent of voice memory.
3. Update `src/listen/controller.ts` to forward choices, stop on local failure and
   ignore previous starts, including permission granted after stop. Release late
   tracks. In `src/listen/capture.ts` guard every step after permission, including
   AudioContext construction and wiring. Stop all tracks and close any created
   context on failure, even when the controller received no input. Inject both
   failures in `src/listen/capture.test.ts` and assert resource release.
   Exercise stop, pause, timeout, overflow and restart in
   `controller.test.ts`. Add `tinyasr.test.ts` and `tinyasr.worker.test.ts` for
   16/44.1/48 kHz duration and continuity, replay changes, expiry races, word
   commits, duplicate finals, silence and worker failure. Check built asset URLs
   under `/nunchi/` and adjust `src/csp.ts` and `src/csp.test.ts` together if needed.

### C. Settings and table trial

1. Add `tinyasr` to `src/core/types.ts` and `src/core/storage.ts`. Test legacy
   restores, unknown values, preserved keys and no Ears URL requirement in
   `src/core/storage.test.ts`. Add preparation and removal in
   `src/ui/listening-fields.ts` and `src/ui/settings-dialog.ts`. Recompute the
   selection after language changes. Prevent a stale download from marking a
   different set ready. Keep errors and controls accessible by keyboard.
2. In `src/app.ts` choose the adapter and local status explicitly before the
   Ears fallback. Include both display languages in listen invalidation. Clear
   pending work on visibility loss. Render the owner's timed choice through
   `src/ui/pane.ts` and `src/styles.css`. Provide English, Turkish and Korean
   messages in `src/core/languages.ts` and local failure handling in
   `src/listen/present.ts`. Announce the choice once, without moving typing focus.
3. Extend `src/app.test.ts`, `src/app.voice.test.ts`, `src/app.room.test.ts`,
   `src/ui/pane.test.ts`, `src/listen/present.test.ts` and
   `src/listen/live-translator.test.ts`. Verify a late draft after a switch
   cannot reappear, one final creates one anonymous message, and no pending
   audio or choices reach the family or relay. Test that existing engines,
   typed messages, translation retry and independently paired rooms still work.
4. Create a local-only test page in `tests/tinyasr-replay.html`, excluded from the
   public build. Serve it with the production worker on a trusted local test origin.
   Select a local WAV, feed capture-sized frames in real time, disable translation,
   rooms and uploads, and export A's run format to private storage. Replay the
   held-out set through the built worker on each device. Apply A's per-language
   gates without manual rescue before any user trial. Delete test copies after scoring.
5. Smoke-test desktop Chrome/Edge, then iPhone Safari and installed PWA separately,
   Android Chrome and Mac Safari. Inspect outbound traffic with a mock translator.
   Test real translation only with consent. Compare cold/warm starts and a full
   hour per target. Log peak memory where available, battery, heat, queue growth,
   interruptions, eviction and language switches. Try two warm packs only if
   reloads dominate delay. Document supported combinations and removal in
   `README.md` after evidence. Keep failing combinations out of the release.

**Timing gate.** Report p50 and p95, eligible counts and misses. On paced replay
use first partial minus labelled onset and final receipt minus labelled end.
On phones measure first painted caption from onset, final text and translated
paint separately from speech end. Aim for p50 under 500 ms to a caption and
under 700 ms to final text. The initial 600 ms silence window leaves little
time for decoding. Report misses honestly. Compare p95 translation delay, visible
wrong-side drafts and translation calls per minute against a fresh Whisper run.
Hold release for crashes, leaked audio, stale turns, wrong-side regressions or
unexplained latency and cost regressions. Never average manual waits into automatic
decoder time.

### D. Conditional CPU and hybrid work

1. In Ears isolate MLX in `src/nunchi_ears/asr.py`, `cli.py` and `pipeline.py`.
   Keep the Apple Silicon installation working via platform markers in
   `pyproject.toml` and regenerate `uv.lock`. Remove the tokenizer import in
   `protocol.py` while preserving the accepted language set. Validate selected
   packs independently. In `models.py` prepare only the selected backend.
2. Keep the Ears segmenter in charge of turn boundaries. Feed only new samples
   per live session, catching up from buffered offsets after skipped partial jobs.
   Re-decode final speaker pieces when their bounds differ. Keep Whisper-specific
   probabilities and retries out of TinyASR filters and traces. Update `filters.py`,
   `pipeline.py` and `scripts/bench_score.py` for unavailable fields.
3. Windows also needs a replacement for the Unix `fcntl` lock in `voices.py`
   and private file permissions in `auth.py`, `voices.py` and `recording.py`.
   Verify lock exclusion, token privacy, model wheels, tunnel shutdown and
   clean installation on each target. Block unsupported systems explicitly.
4. Extend Ears tests for CLI, models, protocol, pipeline, filters, voices, auth,
   recording and end-to-end pairing. Re-run the same labelled comparison for
   CPU and hybrid separately. Freeze these proposed hybrid limits
   before evaluating held-out runs against Whisper. Require at least 20% lower
   median time to first caption, at most 0.1 additional visible rewrites per turn,
   no increase in translation calls per minute and no worse p95 final delay.
   Count changes to previously displayed words, excluding simple appends.
   If any limit fails, restart without the flag on Apple Silicon. No client
   migration is required.

### Verification for each delivery

Run `uv run pytest` in Ears and `npm test` plus `npm run build` in Nunchi for the
affected repo. Run real model tests separately with `uv run pytest -m slow` on
prepared hardware. Run the changed-file complexity, duplication and mutation
checks for source changes. Retain private measurement artifacts outside both repos.
Only the plan is delivered here.

*Drafted with EGM*
