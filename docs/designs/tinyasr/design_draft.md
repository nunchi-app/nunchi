# TinyASR in Nunchi Listen

**Author** Necmi Kural · **Proposed** 2027-01-01 · [Scope](concepts_brief.md) · [Prior evaluation](../tinyasr_evaluation.md)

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
  separate. A fluent mid-sentence switch remains a measured limitation.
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

Check the upstream runtime and model links in the [evaluation](../tinyasr_evaluation.md#upstream-references)
when pinning a build. Record the library revision, per-file version, digest, size
and applicable license with the release. Browser and native builds must agree on
the candidate languages and replay the same synthetic event fixtures.
