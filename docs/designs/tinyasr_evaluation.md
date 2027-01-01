# TinyASR for Nunchi Listen mode

**Recommendation:** benchmark TinyASR on a real dinner recording, then prototype a phone-only
engine. Keep Whisper large-v3-turbo as the Mac default during evaluation. The largest potential
benefit is letting someone open Nunchi and listen without setting up a Mac, a tunnel or a speech
API key. A CPU engine could also bring nunchi-ears to Windows.

This is a design evaluation of [Nunchi at dbfa882](https://github.com/nunchi-app/nunchi/tree/dbfa882)
and [nunchi-ears at ffa2a28](https://github.com/nunchi-app/nunchi-ears/tree/ffa2a28). No TinyASR
inference, device tests or dinner comparisons have been run for this assessment. The Hugging Face
card was inaccessible during review. Model details and results below come from the upstream
repository, integration guide, demo source and benchmark linked at the end.

## What we would offer

| Listen option | Where audio is processed | Speaker support | Speech service cost |
|---|---|---|---|
| On-device TinyASR (proposed) | Phone or desktop browser | Initially anonymous | None |
| Nunchi Ears | Paired computer, currently Apple Silicon | CAM++ and opt-in voice memory | None |
| Soniox | Provider | Provider labels | Metered |
| Deepgram | Provider | Provider labels | Metered |

With browser recognition, audio stays on the device and we avoid sending roughly 115 MB/hour
of 16 kHz mono PCM. Model downloads still need connectivity on first use. Draft and final text
still go to the selected translation provider. Offline captions would require cached code and
models. Translation still needs the provider, and the second phone still needs the Ears room relay.

## Evidence and trade-offs

TinyASR uses INT4 Zipformer models (~60M parameters per pack) with a Rust runtime, C API and
WebAssembly SIMD. It provides streaming hypotheses, committed words, timestamps, punctuation,
capitalization, Silero voice activity detection, end-of-utterance estimates, a context API for
names and a more accurate second pass over recorded audio. TinyLID is a separate language
identifier. Upstream lists 75 languages and script variants. It does not supply the speaker
identification and memory we use at the table.

Our Mac engine runs Whisper large-v3-turbo (~809M parameters, ~1.6 GB download) with MLX on
the GPU. It repeatedly decodes trimmed audio windows for live updates, reuses encoder output
for language selection and retries uncertain lines. TinyASR can update the open sentence as
audio arrives. We need to measure how often that text changes before sending it to translation.

### Recognition accuracy

Upstream benchmark, error percentages rounded to two decimals. Lower is better. Compare within
each row. Korean uses character error rate (CER), Turkish and English use word error rate (WER).

| Language | Dataset | Metric | TinyASR | Whisper large-v3-turbo |
|---|---|---|---:|---:|
| Korean | FLEURS | CER | 5.51% | 5.14% |
| Korean | Common Voice 17 | CER | 5.06% | 6.64% |
| Turkish | FLEURS | WER | 7.55% | 6.34% |
| Turkish | Common Voice 17 | WER | 7.88% | 15.09% |
| English | FLEURS | WER | 7.77% | 4.69% |
| English | Common Voice 17 | WER | 13.48% | 10.36% |

Korean is close on FLEURS and favors TinyASR on Common Voice. Turkish varies substantially by
dataset. English favors Whisper on both. These scores do not establish performance for streaming,
far-field family conversation, overlapping voices, dishes, dialects or language switches. The
Whisper column comes from upstream's run. Our decoding and filtering may change the comparison.

### Speed and footprint

Upstream reports these multiples of real time for full-context second-pass decoding (beam 4).

| Device | Runtime | Throughput |
|---|---|---:|
| Samsung Galaxy Z Fold7 | Native | ~48× |
| Apple M5 Pro | Native, four threads | ~155× |
| Apple M5 Pro | WASM, one thread, relaxed SIMD | ~65× |
| Apple M5 Pro | Chrome WASM, four threads | ~90× or more |

Throughput alone cannot predict time to first caption, silence detection, translation latency
or sustained iPhone performance. Our older M3 measurement (~2.5 s median and ~2.8 s p95 from
speech end to translation through the tunnel) predates changes to Whisper and live translation.
Remeasure that path alongside the prototype.

| Download | Approximate compressed size |
|---|---:|
| Korean | 36 MiB |
| Turkish and Azerbaijani | 30 MiB |
| English, Russian and Ukrainian | 32 MiB |
| TinyLID | 4 MiB |
| Silero VAD | 2 MiB |

Budget ~72 MiB for KO/TR or ~104 MiB for KO/TR/EN, plus WASM and app assets. Pack groupings
can change. Resolve the latest compatible version per selected language from the model manifest,
deduplicate packs, pin versions for benchmarks and cache only selected assets. Show download
progress and handle cache eviction. Upstream estimates ~120 MiB RAM per loaded ASR model.
Three resident packs could therefore consume ~360 MiB before workers, buffers and UI. Compare
keeping packs warm with loading on demand, including the first turn after a switch.

## The main risk is sending a turn to the wrong reader

[The router](../../src/listen/router.ts) chooses a screen by spoken language. A bad language
guess can hide a line from the person who needs the translation. TinyASR takes **one language
code per recognition session**, even when a pack contains several languages. A switch needs a
new session and replay of buffered audio. TinyLID can revise its guess after the first seconds.

Use this sequence as a regression case with short replies and alternating speakers.

| Speaker | Speech | Expected language |
|---|---|---|
| Mother | 맛있어요? | ko |
| Owner | Yes, it's really good. | en |
| Father | 많이 드세요. | ko |
| Owner | Çok teşekkür ederim. | tr |
| Mother | 네. | ko |

1. Restrict TinyLID to the guest language and the owner's enabled languages. Skip detection
   when there is only one. A shared pack should never expand the candidate list.
2. Buffer the current turn in memory, use speech-only samples and recheck language as evidence
   accumulates. Upstream suggests checks at 1, 2, 5, 10 and 20 seconds for dictation. A dinner
   reply may end before the first check. Avoid assuming the last talker's language carries over.
3. If the guess changes, replay the turn with the new code and invalidate stale translations.
   For uncertain replies, test decoding the top two candidates and measure the extra time and
   memory. Validate any selection rule before comparing scores across models. Allow manual correction.
4. Test 네, 응, 아니, Evet, Yok, Yes and Okay separately. On Ears, try the known speaker's
   language history as a weak prior. Keep language as the routing signal.
5. Test switches within a single turn separately from changes between speakers. Try splitting
   on VAD pauses and detecting each piece, as Ears already does. Replaying a whole mixed
   sentence in another language can still lose half of it.

## Browser implementation proposal

- Add a TinyASR [ListenEngine](../../src/listen/types.ts) in `src/listen/tinyasr.ts` with
  `tinyasr.worker.ts` for blocking inference. Reuse [capture](../../src/listen/capture.ts).
  Ensure 16 kHz mono and normalize Int16 frames to float samples in [-1, 1].
- Run Silero VAD, TinyLID and streaming ASR in the worker. Map partial and committed words to
  a stable segment key. A word commit can occur mid-turn. Finalize once per utterance, handle
  replacements, and drop stale drafts on stop or language changes. Reuse the
  [live translator](../../src/listen/live-translator.ts). Emit a null speaker initially.
- Pass the user's Words and names list through the context API and measure false insertions
  alongside correctly recovered names. Whisper prompts previously caused wrong-language text
  and spurious terms on real conversations.
- Start with single-threaded WASM SIMD. WebGPU is unnecessary. Serve workers and WASM locally,
  review [CSP](../../src/csp.ts) and its tests for narrowly scoped `'wasm-unsafe-eval'` where
  required. Only explore threaded builds after testing cross-origin isolation and
  SharedArrayBuffer on our deployment.
- Smoke-test Mac Chrome and Windows Chrome/Edge first. Check Safari on Mac, Android Chrome on
  midrange hardware, then iPhone Safari and installed PWA separately. Prioritize sustained
  memory, battery, thermal throttling, interrupted microphones and screen locking on iOS.
  Verify a warm restart without network access for recognition and inspect outbound traffic
  to confirm no audio leaves the browser.

## Native Mac and PC proposal

Keep the existing WebSocket protocol, turn splitting, CAM++ speaker clustering, opt-in voice
memory and room relay. Isolate recognition behind a backend interface. Bind the Rust C API
from Python and keep models resident across turns. Proposed options are
`nunchi-ears --engine tinyasr` and `nunchi-ears --engine whisper`.

- **Apple Silicon:** run TinyASR on CPU alongside the existing MLX baseline. Compare streaming
  only, streaming plus TinyASR second pass and a hybrid with Whisper.
- **Windows Intel/AMD, Intel Mac and Linux:** upstream ARM and x86 SIMD kernels make CPU-only
  operation plausible. Validate builds, Python bindings, audio dependencies, speaker models,
  packaging and tunnel setup on each target. These platforms remain unverified.
- Make MLX optional in `pyproject.toml`, isolate imports in `asr.py` and remove the tokenizer
  dependency in `protocol.py` for non-MLX runs. Review Whisper-specific log probabilities,
  hallucination guards and retry thresholds before sharing any filters across engines.
- **Hybrid experiment:** TinyASR streams drafts on CPU while Whisper produces the final text
  on GPU after each turn. Keep one segment identity. Measure first-caption gains, GPU work,
  draft churn, extra translation calls and language disagreements. Keep the simpler path
  if revisions make the conversation harder to follow.

## Evaluation plan and decision criteria

1. Extend [the Ears benchmark](https://github.com/nunchi-app/nunchi-ears/blob/ffa2a28/scripts/bench.py)
   with a TinyASR adapter or emit its existing run format. With everyone's agreement, label the
   same dinner excerpts once and replay locally against both engines. Keep audio and labels
   out of Git. Cloud comparisons require separate consent. Record engine revisions, pack
   versions, hardware, thread count and whether decoding was live or second pass.
2. Score full stretches including silence, missed turns, names, noise and overlap. Reuse mixed
   error rate, must-have words, speaker attribution and final delay. Add language labels,
   per-language CER/WER, wrong-screen rate, short-reply recall and first-partial timestamps.
   Compare anonymous browser captions separately from speaker-aware Ears runs.
3. Prototype the browser path and tune KO/TR/EN routing. Measure cold and warm starts, peak
   memory, battery drain and p50/p95 delays in real time. Track speech onset to first caption,
   speech end to final transcript and speech end to displayed translation separately.
4. Validate Windows and Intel Mac builds, then compare the hybrid on Apple Silicon. Keep
   Whisper available until dinner tests demonstrate adequate accuracy and stable routing.

Initial targets for discussion, all unmeasured:

| Measure | Proposed goal |
|---|---|
| Korean CER and Turkish WER | Close to or better than our Whisper baseline |
| English WER | Quantify the regression and review meaning-changing errors |
| First visible caption | Under 500 ms from speech onset |
| Final transcript | Under 700 ms from speech end |
| Correct language per labeled turn | Above 97% |
| Short replies captured | Above 95% for replies under one second |
| Names and key terms | Improve recall without increasing false insertions |
| Phone endurance | 60 minutes uninterrupted, record battery and thermal behavior |

Subjective priorities on a ten-point scale, based on fit and potential value only: browser ASR
9, Windows enablement 9, lightweight Mac recognition 9, hybrid experiment 9, multilingual dinner
use 7, immediate Whisper replacement 6. Routing and short-reply results should drive adoption.

## Upstream references

- [TelegramMessenger/TinyASR model page](https://huggingface.co/TelegramMessenger/TinyASR)
  and [model manifest](https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models.json)
- [Runtime, model table and licensing](https://github.com/dkaraush/tinyasr).
  Upstream reports Apache 2.0 for the library and model files, MIT for Silero VAD.
  Check notices for the exact assets distributed.
- [Integration guide](https://github.com/dkaraush/tinyasr/blob/main/INTEGRATION.md)
- [Full benchmark including Whisper large-v3-turbo](https://dkaraush.github.io/tinyasr/benchmark.html)
- [Browser demo](https://dkaraush.github.io/tinyasr/web/) and
  [WASM worker implementation](https://github.com/dkaraush/tinyasr/blob/main/web/index.html)
