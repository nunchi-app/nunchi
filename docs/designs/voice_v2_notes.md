# Nunchi v2 — Voice: notes and candidates

Status: idea capture, not a design. Write `concepts_brief` / `design_draft` for voice
before building any of this. Items marked *(verify)* were not checked against a primary
source when these notes were written (2026-11-29).

## Shape

Keep the context-aware **text** translation from v1 as the core. Voice is input and
output wrapped around it:

```
speak ─► ASR ─► editable transcript ─► LLM translation (v1, with context) ─► TTS ─► other side hears it
```

Do not use direct speech-to-speech models as the main path: the LLM step is where
context, names and Korean honorifics are handled.

## Constraint that shapes everything

v1 has no server: a static PWA plus the owner's own key. Each voice option either keeps
that or adds a backend the owner runs themselves.

| Tier | What | Server? | Notes |
|---|---|---|---|
| 0 | Web Speech API: `SpeechRecognition` + `speechSynthesis` | none | Free, ships fastest, ko/tr/en voices exist on iOS and Android. Quality and privacy depend on the browser; Chrome sends audio to Google *(verify current behaviour)*. The phone keyboard's dictation mic already works in v1. |
| 1 | Hosted, OpenAI-compatible `/audio/transcriptions` and `/audio/speech` with the owner's key | provider | Same BYOK pattern as v1. DeepSeek has no speech API, so this means a second key (OpenAI, Groq, …). |
| 2 | In-browser models (WebGPU / WASM) | none | Private, but model downloads are large and phone speed needs measuring. Candidates: Whisper via transformers.js, sherpa-onnx streaming models, an Omnilingual CTC 300M ONNX export *(verify that a browser-sized export works)*. |
| 3 | Own-voice TTS (voice cloning) | GPU, run by the owner | Most natural ("my own voice, speaking Korean"). Needs an optional companion service with an OpenAI-compatible `/audio/speech` endpoint; the PWA stays static and calls it by URL. |

## Candidates from the links you shared

**Speech recognition (ASR)**
- [openai/whisper](https://github.com/openai/whisper): MIT, multilingual including Korean
  and Turkish. Fast runtimes exist: faster-whisper, whisper.cpp, transformers.js.
- [facebookresearch/omnilingual-asr](https://github.com/facebookresearch/omnilingual-asr):
  Meta, 1,600+ languages; CTC and LLM-ASR models from 300M to 7B, with improved v2
  checkpoints (Dec 2025). License listed as NOASSERTION on GitHub *(verify model license)*.
- [Emre-Akgul/fast-omniasr](https://github.com/Emre-Akgul/fast-omniasr): MIT, ONNX and
  TensorRT runtime for Omnilingual CTC models. Its benchmark: 30 s clip in 76 ms
  (TensorRT FP16) on a laptop GPU. A good basis for a tier-3 server, or for tier 2 if the
  300M model runs in the browser.
- [Emre-Akgul/turkish-asr-model-evaluation](https://github.com/Emre-Akgul/turkish-asr-model-evaluation):
  one CLI to score faster-whisper, Omnilingual, NeMo, Qwen3-ASR and a sherpa-onnx Turkish
  streaming model, plus a live WER/CER leaderboard. Use it to pick the Turkish ASR; Korean
  needs the same comparison (for example FLEURS `ko_kr`).

**Speech synthesis (TTS) and own voice**
- [coqui/XTTS-v2](https://huggingface.co/coqui/XTTS-v2): clones a voice from a few seconds
  of reference audio, cross-lingual, includes Turkish and Korean. Coqui Public Model
  License: non-commercial *(verify)*.
- F5-TTS: MIT code, but the released weights are non-commercial *(verify)*. Orkhon-TTS is
  an F5-based Turkish model.
- OpenVoice V2: MIT, a tone-color converter on top of a base TTS. Lists Korean among its
  native languages *(verify)*.
- RVC (Retrieval-based Voice Conversion): MIT. Converts any TTS output into a target
  voice, but needs about 10 minutes of training audio.
- [Emre-Akgul/turkish-tts-generation](https://github.com/Emre-Akgul/turkish-tts-generation):
  ISC, one template that generates comparable Turkish samples from 10 models: Trendyol-TTS,
  Chatterbox Multilingual V3, VoxCPM2, Orkhon-TTS, MOSS-TTS-Nano, Supertonic 3, XTTS-v2,
  OmniVoice, Freya-TTS and Fish Audio S2 Pro. Use it to listen and choose for Turkish.
- Alibaba and ByteDance: CosyVoice (Apache-2.0, Korean supported *(verify)*), Qwen3-ASR
  and Qwen TTS models, ByteDance MegaTTS3 *(verify licenses and Korean support)*.
- Not usable: Microsoft VALL-E and OpenAI Voice Engine were never released as models you
  can run *(verify that this has not changed)*.

## Rules to carry into the design

- **Consent.** Clone only the owner's own voice, with their consent. Never clone a
  guest's voice from conversation audio. Mark synthesized speech as synthesized in the UI.
- **Licenses.** Nunchi stays Apache-2.0 and never bundles non-commercial weights. It calls
  backends the owner chooses and runs.
- **ASR errors are worse than typos.** Show the transcript and let the speaker fix it
  before sending, especially on the Korean side where honorifics carry meaning.
- **Latency budget.** Aim for about 2 s from end of speech to start of playback:
  ASR ≈ 0.5 s, LLM ≈ 0.7 s (measured in v1), first TTS audio ≈ 0.5 s.
- **One device.** Push-to-talk in the writer's half, and auto-play on the reader's half
  with a mute toggle. Two people talking into one phone needs a turn-taking rule, and the
  writer swap from v1 already is one.

## Open questions

1. Is tier 0 good enough for Korean elders' speech? Test it before building anything bigger.
2. Which Korean ASR and TTS lead on quality? Neither linked evaluation covers Korean.
3. Own voice: is a one-time 6–10 s reference (XTTS-style) enough, or do we need RVC
   training for it to sound like you?
4. Where does the tier-3 server run: the owner's laptop on the same Wi-Fi, a home GPU, or
   a rented GPU? Each needs https and CORS for the PWA to reach it.
