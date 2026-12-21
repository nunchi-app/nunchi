# Architecture research: the best system for live, speaker-aware table translation

Status: research summary, 2026-11-30. Question from the owner: what is the most suitable system for
uninterrupted, accurate, speaker-aware live translation at a Korean family table (like captioning glasses),
not bound to DeepSeek or Whisper? Four parallel web-research passes (cloud services, open models, example
products, speech-to-speech) plus our own measurements (`voice_v3_*`). Vendor numbers are mostly
self-published; nothing below except our own spikes has been run on the owner's audio.

## 1. What the example products actually do

| Product | Engine | Korean | Latency | Speakers at a table | Mixed languages |
|---|---|---|---|---|---|
| Even Realities G2 Translate/Conversate | Cloud via the phone app; vendor not disclosed | yes | "fast", no figures | **no speaker labels** (planned) | not stated |
| Meta Ray-Ban (Display) | cloud; vendor not stated | live translation added Korean (2026) | not stated | no | not stated |
| Apple Live Translation (AirPods, iOS 26.1+) | on-device | yes | not stated | two-party only | not stated |
| Google Gemini Live Translate | Gemini native audio, cloud | 70+ languages | "a few seconds behind the speaker" | no | auto-detects |
| Timekettle X1/W4 | proprietary, cloud-first, offline Korean | yes | 3–5 s (review) | claims 20 people, unverified | not addressed |
| XRAI / AirCaps / Captify glasses | Azure, AWS, Deepgram, OpenAI (XRAI) | partly | not stated | paid tiers / experimental | XRAI auto-detect |

Lessons: nobody ships multi-speaker labels plus translation plus code-switching at a table; the
leaders sit "a few seconds" behind and hide it by **streaming text continuously and revising it**;
the original is shown next to the translation; a microphone near the talkers (our phone in the middle)
beats a body-worn one.

## 2. Candidate engines

### Cloud (browser-direct, user's own key)

| Service | Korean | Speaker labels while streaming | ko+en in one sentence | Translation in the stream | Browser temp keys | $/hour |
|---|---|---|---|---|---|---|
| **Soniox** (stt-rt-v6) | yes | yes, per token | **yes, per-token language ID** | **yes, ko↔en two-way, starts mid-sentence** | yes (1–3600 s, single use) | 0.18 incl. translation |
| AssemblyAI 3.7 Realtime | yes | yes, 10+ | yes (claimed) | no | unverified | 0.30 |
| Deepgram Nova-3 Multilingual | yes | add-on | claimed | no | unverified | ~0.47 |
| OpenAI gpt-realtime-translate | output ko | no | untested | speech-to-speech, 13 outputs, no Turkish out | yes | ~2.0 |
| Gemini 3.5 Live Translate (preview) | yes | no | degrades on fast switches | speech-to-speech | yes | ~2.2 |
| Speechmatics, Google Chirp 3, ElevenLabs Scribe, Azure | weaker fit: no ko+en pack, no streaming diarization, or unverified |

Soniox is the only service with every capability the table needs on one socket. Unknowns: its
diarization quality (a competitor's benchmark puts its DER at 31.8 %), far-field overlap, no Korean data
region (US/EU/JP/IN), and no published Korean error rate.

### Open / local (our own engine, nunchi-ears)

| Block | Best candidate | Why | Risk |
|---|---|---|---|
| Live ASR | **NVIDIA Nemotron 3.5 ASR Streaming 0.6B** (true streaming, 80–1120 ms chunks, Korean CER ~7.1–7.6 on FLEURS, MLX build exists, commercial-OK licence) | real word-by-word captions instead of re-decoding | not run on M3 yet; code-switching unknown |
| Final ASR / corrector | Whisper large-v3-turbo (our trimmed encoder, `42f19d9`: ~0.5–0.8 s) | best Korean accuracy we have | code-switching: 26 % mixed error on the HiKE Korean-English benchmark; fine-tuning on natural code-switched speech cut Whisper-Medium from 31 % to 9 % |
| Streaming diarization | LS-EEND (up to 10 speakers) or NVIDIA Streaming Sortformer (≤ 4) via FluidAudio (Core ML) | handles overlap; our CAM++ clustering does not | Swift/Core ML side process; real-table accuracy unknown |
| Streaming translation | SimulStreaming's confirmed/unconfirmed split, then DeepSeek, or a local model (Hy-MT2 1.8B MLX, TranslateGemma) | translate stable prefixes while people talk | local MT Korean quality unmeasured |
| Phone-only | sherpa-onnx streaming Zipformer Korean (CER 7.5, Apache-2.0) or Apple SpeechTranscriber | no Mac needed | Korean-only; Apple ko-KR unverified |
| Skip | SeamlessStreaming (84 % error on ko+en mixing; non-commercial licence), Kyutai (no Korean), Parakeet v3 (no Korean), SenseVoice (our spike) |

### Speech to speech (earbuds, later)

| Option | ko / en / tr | Owner's voice | Notes |
|---|---|---|---|
| Alibaba Qwen LiveTranslate-Flash-Realtime (API) | yes / yes / yes | **real-time cloning** | ~2.3 s; data to Alibaba; consent terms undocumented |
| OpenAI gpt-realtime-translate | ko out, no tr out | adapts tone, no cloning | $0.034/min |
| Open cascade: ASR → MT → **Qwen3-TTS** (Apache-2.0, 3 s cloning, MLX port) | ko, en; no tr | yes | run on the M3; Turkish needs another TTS |
| Open cascade: ASR → MT → **Chatterbox Multilingual V3** (MIT, 0.5B, 23 languages) | **ko, en, tr** | yes, from a short clip | checked on GitHub 2026-11-30: active (last push 2026-11-04, not archived; the research pass's "retired" was wrong), Perth watermark in every output; first-audio latency on the M3 not measured. The fast Turbo/Nano variants are English only |
| External local TTS server: **VoiceStudio** (AGPL-3.0; ElevenLabs-compatible `/stream` & WS `/stream-input`; 15+ engines incl. OmniVoice, CosyVoice 3, MLX-Audio) | depends on engine (OmniVoice: 646 langs; CosyVoice 3 / MLX-Audio / etc.) | yes (cloning) | evaluated 2026-12-05: useful for earbuds prototyping, comparing ko/en/tr TTS engines on M3, and generating synthetic multi-speaker dinner test clips (`POST /v1/text-to-dialogue`). Keep strictly external (AGPL-3.0; never copy code into Apache-2.0 Nunchi); default OmniVoice weights are CC-BY-NC so pick Apache-2.0/MIT engines for defaults. Not a fit for nunchi-ears live ASR (single-speaker dictation WS, no live diarization/voice memory, ~457 MB idle Electron/Python stack) or phone-only (iOS needs 7-day sideload). 16 GB M3 RAM contention alongside nunchi-ears and TTFA latency unmeasured |
| Avoid in an Apache-2.0 project | XTTS-v2, F5-TTS weights, Fish S2, Seamless, IndexTTS2 (non-commercial licences) |

Consent design for any cloning: only the owner's own voice, enrolled by the owner with a recorded consent
statement, stored locally, output labelled as synthetic.

## 3. Architectures

**A. Soniox engine (cloud, BYOK).** The PWA streams the phone mic straight to Soniox with a temporary key.
Soniox returns tokens with speaker, language and a two-way ko↔en translation as people talk; Nunchi routes
by language and speaker, shows the translation live, and optionally polishes finished lines with DeepSeek
(context, honorifics, names). No Mac needed. This was v2's planned "increment 2".
- For: everything the goal asks for exists today in one service; weeks, not months; ~$0.18/h.
- Against: audio leaves the house to a US/EU/JP provider; diarization quality unproven; vendor dependency.

**B. Own engine v3 (local, nunchi-ears).** Nemotron streaming for live captions, trimmed Whisper for finals,
streaming diarization (LS-EEND/Sortformer) plus our CAM++ identity layer, partial translation with a
confirmed/unconfirmed split, later a code-switching fine-tune of Whisper.
- For: private, no per-hour cost, ours (the owner's original "our own Soniox").
- Against: months of R&D, each block unproven on Korean table audio; the fanless M3 runs everything.

**C. Both, measured on the same audio.** Build A now as the engine for the next dinner, and in parallel add
an opt-in, consented recording of that dinner to nunchi-ears, plus an offline bench that runs Soniox, our
Whisper pipeline, Nemotron and AssemblyAI on the same recording (and on the HiKE code-switching test set).
Choose where to invest in B from numbers, not vendor pages.

## 4. Recommendation

**C**, starting with A. It is the shortest path to a good next dinner, and it gives a reference to measure our
own engine against. The v3 work already done (trimmed encoder, filters) stays in nunchi-ears; v3's
remaining PWA work (owner routing, "This is me", live caption hand-off) is engine-independent and applies to
both. Earbuds come after captions work: Qwen LiveTranslate (cloud) or Qwen3-TTS (local) with consented
owner-only cloning.

### Decisions (the owner, 2026-11-30)

1. **Path C**: Soniox now, our own engine measured against it.
2. **Cloud only as an option**: the default engine stays nunchi-ears on the Mac; Soniox is chosen in Settings.
3. **Record the next dinner** with everyone's agreement; the recording stays on the Mac.

### Roadmap that follows

Because the default engine is our own, its live experience comes first:

| # | Work | Repo | Status |
|---|---|---|---|
| 1 | Consented recording: `nunchi-ears --record` saves each session's 16 kHz audio and the messages sent, on the Mac only; `ready` carries `recording: true` and both halves of the PWA show a recording mark while listening | ears + PWA | done (`4bb1983`, `e12fda2`) |
| 2 | ~~v3 P3: owner's Korean "as said", sticky owner, "This is me"~~ replaced by speaker labels on every line, both halves (v3 §5.0), short lines get a speaker, Korean token cap | both | done (`866a788`, `3b7426d`) |
| 3 | v3 P4: live translation of partials, captions on both halves | PWA | done (`e141542`) |
| 4 | **Voice memory** (owner's idea, 2026-11-30): people named once are recognised in later sessions | ears + PWA | done (`7634f91`, `19c8418`, `c52bd8d`, `d2ebc65`) |
| 5 | Soniox engine option (BYOK, temporary keys, speaker and language per token; DeepSeek still translates) | PWA | built (`d28a113`), not yet tried on the live service |
| 5a | The phone sends 16 kHz instead of 48 kHz (low-pass and decimate in the capture worklet): ~115 MB per hour of listening on mobile data instead of ~350 MB, for both engines | PWA | done (`42ceca8`) |
| 5b | Deepgram engine option (Nova-3 `multi`: ko, en, tr in one stream, speakers per word; BYOK key as the socket's `token` subprotocol; $200 free credit, then ~$0.47/h). Soniox and Deepgram share one cloud module; this also fixed two Soniox bugs (a key error said "nunchi-ears"; a dropped connection lost the sentence being spoken) and its browser `fetch` call. Design: `deepgram_engine_design.md` | PWA | built, not yet tried on the live service |
| 5c | Word list (Settings → Words and names): names and the Korean words said inside English reach every engine (Whisper prompt with listed Hangul allowed in English lines, Deepgram keyterms, Soniox context terms) and DeepSeek. On synthetic clips: `yabin` → `Yebin`, `NEMSEE` → `냄새`, a lost `김치` kept. Design: `word_list_design.md` | ears + PWA | built; the Whisper prompt was removed after the first real conversation (2026-12-03), where it turned the owner's English into Korean and slowed finals (`word_list_design.md` §5a) |
| 5d | Mixed-language lines: a 16 s window for short lines, a broken line split into language pieces. Design: `mixed_language_design_draft.md` | ears + PWA | phases 0 and 1 done (`f874e3c`, `1e8758a`); phase 2 (the owner's Korean words) waits for `npm run test:live` with a DeepSeek key |
| 6 | Next dinner, recorded; then an offline bench: our engine (Whisper now, Nemotron streaming next) vs Soniox and Deepgram on the same audio | ears | tools ready 2026-12-21, **the dinner is next**: a recording now says how every line was decoded, and `scripts/bench.py` reviews it, runs ears, Soniox and Deepgram on it, and scores them against labels (see below). Nemotron is not in the bench yet |
| 7 | Two-phone mode: each person reads and types on their own phone. nunchi-ears forwards sealed messages, the owner's phone keeps the keys and the conversation. Design: `two_phone_design_draft.md` | both | reading on a second phone is built 2026-12-21; next: a check on real phones, then typing on it; does not block 6 |

### After the recorded dinner

Everyone at the table agrees to the recording first, and separately to their voice going to Soniox or Deepgram; the
bench refuses a cloud run without `--everyone-agreed`. How to run each step is in the nunchi-ears README.

1. `bench.py review` on the evening's `.jsonl` files: the held-out check (flagged lines at most 5 % of lines of 2 s or
   more), every flagged and dropped line, and the delays.
2. Pick 5–10 minutes with several people talking and language switches. `run --engine ears`, then `labels`, and
   correct the table by ear with someone who speaks Korean.
3. `run` Soniox and Deepgram on the same stretch if everyone agreed, then `score`. This is also their first try on
   the live services.
4. Decide from the error rate, the must-have words, the speakers and the delay where to invest: Whisper, Nemotron
   streaming, or a cloud engine. Scores from one table are a guide, not a benchmark.

### Voice memory: rules it must keep

A voiceprint is biometric data about people who did not install the app, so:

- **Per person, explicit.** Nothing is remembered by default. When the owner names a speaker, a "Remember this
  voice on this Mac" choice stores that one person; the owner asks them first. Unnamed or un-ticked speakers
  are forgotten when the server stops, as today.
- **Numbers, not audio.** Only CAM++ embeddings (the exemplars the registry already keeps) and the name are
  stored, in one file under `~/.config/nunchi-ears/` (mode 0600), never sent anywhere.
- **Names live with the voices, on the Mac.** The PWA sends the name to nunchi-ears; segments of a
  remembered voice carry a stable id and the name, so any phone paired with this Mac shows it (today names
  live in one phone's browser and are lost when the server restarts).
- **Forgetting is one tap or one command.** "Forget this voice" on the chip, and `nunchi-ears --forget-voices`
  for everything.
- **Stricter matching for remembered voices at the start of a session**, so a new guest is not taken for a
  remembered relative; to be tuned on the recorded dinner.
- Engines without voice memory (Soniox) keep today's per-session labels and phone-side names.

## Sources

Soniox: https://soniox.com/speech-to-text/korean, https://docs.soniox.com/stt/rt/real-time-translation,
https://soniox.com/docs/guides/websocket-authentication · AssemblyAI benchmarks:
https://www.assemblyai.com/benchmarks · OpenAI realtime translation:
https://developers.openai.com/api/docs/guides/realtime-translation.md · Gemini Live Translate:
https://aistudio.google.com/docs/live-api/live-translate · Nemotron streaming ASR:
https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b · mlx-audio: https://github.com/Blaizzy/mlx-audio ·
HiKE code-switching benchmark: https://arxiv.org/abs/2509.24613 · FluidAudio (Sortformer, LS-EEND):
https://github.com/FluidInference/FluidAudio · SimulStreaming: https://github.com/ufal/SimulStreaming ·
sherpa-onnx Korean streaming: https://huggingface.co/kangkyu/icefall-asr-ko-streaming-zipformer-174m ·
Qwen LiveTranslate: https://www.alibabacloud.com/help/en/model-studio/qwen3-5-livetranslate-flash-realtime ·
Qwen3-TTS: https://github.com/QwenLM/Qwen3-TTS · Even Realities support:
https://support.evenrealities.com/hc/en-us/articles/14273795154319 · Apple Live Translation:
https://support.apple.com/en-lamr/123185 · Google Live Translate:
https://blog.google/innovation-and-ai/models-and-research/gemini-models/gemini-live-3-5-translate/ ·
Timekettle X1 review: https://www.techradar.com/pro/timekettle-x1-ai-interpreter-hub-review · VoiceStudio: https://github.com/debpalash/VoiceStudio
