# Nunchi Listen Mode: Design Draft

Brief: [voice_concepts_brief.md](voice_concepts_brief.md). Status: draft for stress-test.
Section 5 (server internals) waits for the open-source research.

## 1. Goals

1. With Listen on, every Korean utterance at the table appears on the owner's half as an
   English (owner-language) caption with the speaker's name: a draft while it is spoken,
   and DeepSeek's context-aware translation about a second after it ends.
2. Every utterance the owner speaks in English or Turkish appears on the guest half in
   Korean, with the v1 honorific rules.
3. Hands free: no button press per utterance.
4. Three engines behind one interface: nunchi-ears (Mac), phone-only, Soniox.
5. Typing keeps working, and typed and spoken turns share one conversation and context.

## 2. Pipeline

```
mic ─► AudioWorklet (16 kHz mono PCM) ─► engine ─► segments ─► router ─► conversation
                                                   (partial/final,       │
                                                    speaker, language)   ▼
                                                              DeepSeek queue (v1)
```

- **Engine** turns audio into *segments*: one utterance by one speaker, updated while it is
  spoken (`final: false`) and closed once (`final: true`).
- **Router** decides the direction from the segment language, the agreed rule:
  language = `langB` (Korean) means family (side B); anything else means the owner (side
  A). The owner may speak English or Turkish; their reading language is `langA`.
- A **final** segment becomes a normal v1 `Message` (`from`, `text`, plus `speaker`,
  `via: 'voice'`) and goes through the existing serial DeepSeek queue, history window and
  prompt. That gives spoken turns the same context, retry and persistence as typed turns.
- A **partial** segment is shown as a live caption and never sent to DeepSeek.

## 3. Engine interface (PWA)

```ts
interface Segment {
  id: string;              // stable for one utterance within a session
  speaker: string | null;  // engine label ('1', '2', …); null when the engine cannot tell
  language: string;        // BCP-47 base: 'ko' | 'en' | 'tr' | …
  text: string;            // transcript so far (whole utterance, not a delta)
  final: boolean;
  draft?: string;          // optional engine-made translation draft
}
type EngineEvent =
  | { type: 'state'; state: 'connecting' | 'listening' | 'stopped' }
  | { type: 'segment'; segment: Segment }
  | { type: 'error'; kind: 'mic' | 'connect' | 'auth' | 'engine'; detail?: string };

interface ListenEngine {
  start(audio: MediaStream, emit: (e: EngineEvent) => void): Promise<void>;
  stop(): Promise<void>;
}
```

- `ears` (nunchi-ears): WebSocket client for the protocol in §4.
- `soniox`: WebSocket client for Soniox `stt-rt-v6`. It turns tokens into segments: tokens
  are grouped by `speaker` until an endpoint or a speaker change; `language` comes from the
  tokens; the two-way translation tokens (`translation_status: "translation"`) become
  `draft`. The browser mints a single-use temporary key per session with the owner's Soniox
  key (CORS allows it; checked 2026-11-29).
- `phone`: in-browser VAD + Whisper; `speaker: null` unless a light diarizer proves good
  enough (§6).

## 4. nunchi-ears protocol (WebSocket, JSON + binary)

Client → server
1. `{"type":"hello","token":"…","sampleRate":16000,"languages":["ko","en","tr"]}`
2. Binary frames: little-endian Int16 mono PCM, 20–100 ms each.
3. `{"type":"bye"}` to finish.

Server → client
- `{"type":"ready","engine":"nunchi-ears","version":"…","diarization":true}`
- `{"type":"segment","id":"s12","speaker":"2","language":"ko","text":"…","final":false,"startMs":…,"endMs":…}`
- `{"type":"error","code":"auth|busy|internal","message":"…"}`, then close.

Pairing: on first run the server creates a random token, prints the URL plus token, and
shows a QR code. The owner pastes the URL and token (or scans) in Settings. Token checked
in constant time; one client at a time.

## 5. nunchi-ears server

Assembled from mature parts rather than forked. Research of 2026-11-29: WhisperLiveKit
fixes the language once per session (we need it per utterance); diart needs Python ≤ 3.12
and gated pyannote models; Sortformer caps at 4 speakers.

Per connection:
1. **Decode** Int16 frames to float32 at 16 kHz.
2. **Cut utterances** with Silero VAD (sherpa-onnx `VoiceActivityDetector`, MIT model,
   2 MB): about 500 ms of trailing silence ends an utterance; 12 s forces a cut.
3. **Partials:** while an utterance is open, re-decode its audio with the same Whisper
   model at most once per second, and only when the decoder is idle. Send as
   `final: false`. (Upgrade path: sherpa-onnx Nemotron 3.5 streaming for true streaming
   partials.)
4. **Final:** at the cut, run **mlx-whisper large-v3-turbo** on the utterance. Language =
   the most likely of the session's allowed languages (detect once, take the argmax over
   the allowed set, then decode with that language forced).
5. **Hallucination guard:** drop the segment if VAD speech is under 300 ms, Whisper's
   no-speech probability is high, or the text is a known silence hallucination
   ("시청해 주셔서 감사합니다", "Thank you for watching", …).
6. **Speaker label:** a CAM++ embedding (3D-Speaker, sherpa-onnx, 27 MB) of the utterance,
   matched by cosine similarity against the session's speaker centroids. Above the
   threshold the speaker joins that centroid (running mean); below it, a new speaker is
   created. The threshold is tuned on recorded clips. Upgrade path:
   Nemotron-3-Diarization through mlx-audio (streaming, up to 8 speakers).

Packaging: `server/` in this repo, a `uv` project (Python 3.13), Apache-2.0 code. Models
are downloaded on first run into `~/.cache`; no weights in git. Estimated memory is 3–4 GB.
The estimate of about 1–1.5 s from end of speech to final caption on an M3 is measured in
the server tests before we rely on it.

Reaching the Mac (the PWA needs `wss://`):
- `nunchi-ears --tunnel cloudflare` starts a Cloudflare quick tunnel (`cloudflared`, no
  account; the URL changes on every run).
- `--tunnel tailscale` uses `tailscale serve` (stable URL; Tailscale must be on the phone).
- On start the server prints the URL, the token and a QR code. The QR opens
  `https://nunchi-app.github.io/nunchi/#ears=<wss-url>&token=<token>`; the PWA stores both
  and clears the hash. The fragment never reaches GitHub. On iOS, home-screen apps and
  Safari keep separate storage, so the same text can also be pasted into Settings.

## 6. Phone engine

- VAD: Silero in the browser (`@ricky0123/vad-web`, MIT), cutting utterances the same way.
- ASR: transformers.js on WebGPU with `onnx-community/whisper-base` (whisper-small where
  the device copes), language detected per utterance from the allowed set; WASM fallback.
- No speaker labels in this version. Captions read "Family"; renaming still works per
  utterance. Planned: CAM++ in onnxruntime-web with the same cosine matching.
- Loaded only when this engine is chosen (dynamic import), with a one-time download notice
  (about 200 MB for whisper-base, cached).
- CSP needs `'wasm-unsafe-eval'` in `script-src`, `worker-src 'self' blob:`, and `wss:`
  plus the model host in `connect-src`.

## 7. UI

- **Listen button** on the seam (microphone). When on: a pulsing dot plus "Listening" on
  the owner half and "듣고 있어요" on the guest half, so the family knows. The first time,
  the guest half shows a short Korean note on why the phone is listening.
- **Captions** reuse the bubbles. A Korean utterance on the owner's half shows the speaker
  chip ("Speaker 2" → tap to name, e.g. "Baba"), then the draft (muted, italic), then the
  final translation with the Korean original below. The owner's own speech appears on the
  guest half in Korean, and on the owner's half as their own bubble.
- **Speaker names** last for the session (engine labels reset when a session reconnects).
  The names go into the history tags, so DeepSeek knows who said what: `[B:Baba→English]`.
- **Settings → Listening engine:** Off / nunchi-ears (URL + token) / Phone only / Soniox
  (key, with "audio is sent to Soniox").
- Typing and the writer swap stay as in v1.

## 8. Errors and lifecycle

- Mic denied → owner half: how to allow the mic. Engine unreachable → retry with backoff,
  shown on the seam. A Soniox or ears auth error → Settings.
- Page hidden (iOS) stops the mic; Listen turns off and asks to be turned on again. Wake
  Lock from v1 keeps the screen on.
- A final segment that fails translation uses the v1 error routing and retry.

## 9. Testing

- Unit: segment router, Soniox token→segment grouping (fixtures from the docs), ears
  protocol client against a fake WebSocket, speaker naming, prompt tags with names.
- Server: pytest for the protocol, auth and segmenting with recorded clips; a latency check
  on the M3.
- Manual: a real dinner-like recording (several speakers, Korean + English), phone lying flat.

## 10. Risks

1. Far-field single mic with overlapping speakers: diarization errors are likely, so names
   are easy to fix by tapping and never block captions.
2. The owner's English picked up as Korean (or the reverse) would flip the direction; the
   router uses the segment's language, not single tokens.
3. Tunnel setup is the hardest step for non-technical users; Soniox is the easy path for them.
4. iOS stops the mic in the background; Listen must say so clearly.
