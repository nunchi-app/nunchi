# Nunchi Listen Mode: Design (v2, after stress-test)

Brief: [voice_concepts_brief.md](voice_concepts_brief.md). Review resolutions: §13.

## 1. Goals

1. With Listen on, every Korean utterance at the table shows on the owner's half: the
   live original text while it is spoken (or a draft translation where the engine makes
   one), then DeepSeek's context-aware translation, labelled with the speaker's name.
2. Every utterance the owner speaks (English or Turkish) shows on the guest half in Korean,
   with the v1 honorific rules.
3. Hands free: no button per utterance.
4. Latency, measured from end of speech to translated text on screen, over a recorded
   dinner replay: **p50 ≤ 2.5 s, p95 ≤ 4 s**. The live original-language caption appears
   while the person is still speaking.
5. Typing keeps working, and typed and spoken turns share one conversation.

## 2. Delivery

| Increment | Contents |
|---|---|
| 1 | PWA: engine interface, router, live captions, speaker names, Listen controls, Settings for nunchi-ears, pairing link. **nunchi-ears** server in its own repo (`nunchi-app/nunchi-ears`) with a Cloudflare quick tunnel and a QR code. |
| 2 | Soniox engine (opt-in, other users). |
| 3 | Phone-only engine, after a transformers.js spike (§9). |
| 4 | Earbuds mode with spoken output in the owner's own voice (§12). Starts once 1–3 work. |

nunchi-ears runs **natively** on macOS (`uv tool install …`, one command to start).
Docker on a Mac runs a Linux VM with no access to the GPU (Metal/MLX), so Whisper turbo
would fall back to CPU and miss the latency goal. A Docker image for Linux + NVIDIA hosts
can follow for other users.

## 3. Pipeline

```
mic ─► AudioWorklet (native rate, Int16) ─► engine ─► segments ─► router ─► live area
                                                                     │ final
                                                                     ▼
                                                     Message ─► serial DeepSeek queue (v1)
```

## 4. Engine interface (PWA)

```ts
interface Segment {
  key: string;                       // adapter-built `${session}:${id}`, unique across reconnects
  speaker: string | null;            // adapter-built speakerKey `${session}:${label}`, or null
  role: 'owner' | 'other' | null;    // the engine's view (nunchi-ears: cluster language history)
  language: string;                  // always inside the allowed set
  text: string;                      // whole utterance so far
  final: boolean;
  draft?: string;                    // engine-made translation draft (Soniox)
}
type EngineEvent =
  | { type: 'state'; state: ListenState; detail?: string }
  | { type: 'segment'; segment: Segment }
  | { type: 'drop'; key: string }             // withdraw a live caption (hallucination, cut-off)
  | { type: 'error'; kind: 'mic' | 'connect' | 'auth' | 'engine'; detail?: string };

interface ListenEngine {
  start(input: AudioInput, opts: ListenOptions, emit: (e: EngineEvent) => void): Promise<void>;
  stop(): Promise<void>;
}
interface ListenOptions { languages: string[]; maxSpeakers: number }
```

**Router.** The spoken language decides: `language === langB` → side B (family), anything
else → side A (owner). `role` stays informational. (Revised after a live run: a speaker
cluster that wrongly held two people made Korean family speech look like the owner's,
hiding it from the owner. Language routing fails gently: the owner saying "네" shows as a
family turn.)

**Allowed languages** = `langB` plus the owner's spoken languages. A new setting, "I speak"
(defaults to `langA`), lets the owner add Turkish next to English. The default set has two
languages, which makes detection far more reliable than three.

## 5. What each half shows

| Utterance | Owner half | Guest half |
|---|---|---|
| Family, partial | Live bubble: speaker chip + original text (muted); draft translation if the engine sends one | Nothing |
| Owner, partial | Own live bubble with the recognised text | Nothing |
| Final (both) | Live bubble removed; a v1 `Message` takes its place and renders exactly as a typed turn (pending → streaming → done, v1 error routing) | Same |
| Drop | Live bubble removed | — |

Live bubbles sit in a fixed **live area** below each log, never inside it, so nothing jumps
when a typed message lands first. Messages stay in order of arrival.

**Segment → Message:** `{ id: newId(), from: route(segment), text, speaker, lang: language,
translation: '', status: 'pending' }`, saved, then enqueued. Empty or whitespace finals
are dropped. `speaker` and `lang` are new optional `Message` fields, carried through
`asPending`/`asDone`/`asFailed` and kept by `sanitizeMessage`.

**Backlog.** The queue stays serial, because the context rule depends on it. When a final
arrives and the newest message is a voice message from the same speaker that is still
queued (not yet started), the text is appended to it instead of creating a new message.
Queue depth is logged in the debug overlay; if the replay shows lag anyway, concurrency 2
for voice is the agreed fallback.

## 6. Speakers and names

- nunchi-ears keeps speaker clusters for the **life of the server process** (one dinner),
  so labels survive reconnects and iOS pauses. `ready` returns that process's `session`.
- `speakerKey = ${session}:${label}`. Names live in `nunchi.speakers.v1`
  (`{speakerKey: name}`), saved with the conversation and cleared by Clear. Renaming a
  chip renames every bubble with that key.
- Names are cleaned (no `[`, `]`, `→`, or newlines; at most 24 characters) and looked up when
  the prompt is built: `[B:Baba→English]`, or `[B→English]` without a name. Rule 1 of the
  system prompt and the echo-strip regex both learn the optional `:name`. A rename costs
  one prompt-cache miss.
- The server can merge two labels later (`speakers` event); the PWA then moves names to
  the surviving key.

## 7. nunchi-ears protocol v1

Client → server
- `{"type":"hello","token":"…","sampleRate":48000,"languages":["ko","en"],"maxSpeakers":5}`
  (`sampleRate` = the AudioContext's native rate; `languages[0]` is the family's language, the
  rest are the owner's)
- Binary frames: Int16 little-endian mono at that rate, 40–100 ms each, at most 64 KB.
- `{"type":"ping","t":…}` every 15 s; `{"type":"bye"}` to finish.

Server → client
- `{"type":"ready","session":"…"}`
- `{"type":"segment","id":"12","speaker":"2","role":"other","language":"ko","text":"…","final":false}`
- `{"type":"drop","id":"12"}`, `{"type":"speakers","merge":{"5":"2"}}`, `{"type":"pong","t":…}`
- `{"type":"error","code":"auth|replaced|bad_request|internal","message":"…"}`, then close.

Server rules
- Bind `127.0.0.1:8765`; the tunnel is the only way in.
- `hello` within 5 s; binary frames before `ready` close the socket.
- A wrong token closes the socket. More than 5 failures a minute locks auth for a minute
  (behind the tunnel every peer is 127.0.0.1, so throttling is global).
- `Origin` must be an allowed origin (default `https://nunchi-app.github.io` plus the local
  dev ports; `--allow-origin` adds more).
- Token: 128-bit, URL-safe, in `~/.config/nunchi-ears/token` with mode 0600, stable across
  runs; `--rotate-token` replaces it.
- The newest authenticated client replaces the old one (`replaced`), so a half-open socket
  never locks the owner out. 45 s without a ping closes a client.

## 8. nunchi-ears pipeline (start values; tune on recordings)

1. **Input:** resample to 16 kHz with soxr. The PWA asks for `echoCancellation`,
   `noiseSuppression` and `autoGainControl` all false, since call processing hurts
   far-field speech. Peak-normalise each utterance to −3 dBFS.
2. **VAD:** Silero v5 (512-sample window), threshold 0.5 / end 0.35, min speech 0.25 s, end
   of utterance after 0.6 s of silence, maximum 8 s. Pad 0.3 s before and after from a ring
   buffer.
3. **Turn split:** utterances of 2 s or more go through sherpa-onnx offline diarization
   (pyannote segmentation 3.0, the ungated sherpa-onnx copy, plus CAM++), and are cut at
   speaker changes into separate segments.
4. **One GPU worker** with priorities: finals before partials, stale partials dropped.
   Partials start once an utterance reaches 1.5 s, at most every max(1 s, 2 × the last
   partial's time), never while a final is queued, and not after 150 ms of falling VAD.
   A speculative final starts at 300 ms of silence and is kept if speech has not resumed by
   the cut.
5. **Final decode:** mlx-whisper large-v3-turbo with **one encoder pass**. Language logits
   restricted to the allowed set, then a decode reusing the encoder output. Temperatures
   0.0 and 0.4 only, and no conditioning on earlier text. When the top probability is under
   0.8 or the speech is under 1 s, decode both candidate languages and keep the better
   average log-probability. Reject a `ko` result under 60% Hangul, and an `en`/`tr` result
   containing Hangul. After a speaker has 3 confident (≥ 0.9, ≥ 2 s) utterances, their
   language history weighs in as a 0.85/0.15 prior. Partials lock their language once they
   reach 1.5 s.
6. **Hallucination guard:** drop when no-speech probability is above 0.6 and average
   log-probability is below −1.0. A normalised blocklist (시청, 구독, 좋아요, 자막, 영상,
   `뉴스…입니다`, "thanks for watching", "subtitles by") drops a match only if avg_logprob
   is below −0.7 or the speech is under 1.5 s. Also drop: more than 10 Hangul syllables or
   5 English words per second of speech; repetition loops (a 1–4 token run repeated 3 or more
   times, if collapsing it removes more than half the text). Short real phrases (네, 감사합니다)
   survive when no-speech probability is under 0.4 and speech lasts at least 0.4 s.
7. **Speakers:** CAM++ embeddings, only from 1 s or more of speech; shorter segments get
   `speaker: null` or inherit the previous speaker across a gap under 0.5 s. Join if the best
   score is ≥ 0.55. Create a new speaker only if the best score is < 0.35, the segment is
   ≥ 2 s, and the count is under `maxSpeakers`. In between: assign the best match and do not
   learn from it. Learn only from single-speaker segments of 1.5 s or more that win by a
   margin of at least 0.1. Keep up to 30 exemplars per speaker and score against the mean
   of the top 5. The owner cluster is the one whose confident utterances are in the
   owner's languages; it sets `role`.

Packaging: `uv` project on Python 3.13 with mlx-whisper, sherpa-onnx, soxr, numpy,
websockets and qrcode. Models download on first run to `~/.cache` (Whisper turbo about
1.6 GB, VAD 2 MB, CAM++ 27 MB, segmentation 6 MB). Code is Apache-2.0; no weights in git.

**Start-up:** `nunchi-ears` starts the server, starts `cloudflared tunnel --url
http://127.0.0.1:8765` if it is installed, reads the `https://…trycloudflare.com` URL and
prints the token, the pairing link and a QR code. The quick-tunnel URL changes on every
run; the token does not.

## 9. Phone engine (increment 3)

- Starts with a spike: transformers.js on WebGPU, whisper-small (fp16 encoder, q4/q8
  decoder), restricted language detection as one decoder step over `<|ko|>` and the owner's
  language tokens, and Korean CER measured on the recorded dinner. whisper-base is offered
  only if its CER stays under 35%, and with a visible "low accuracy" label. SenseVoice-small
  and sherpa-onnx's Korean streaming zipformer are benchmarked as alternatives.
- WebGPU only; without it the engine is listed as "not supported on this phone, use typing".
- Finals only (no partials) unless a device benchmark shows decoding under 0.5× real time.
- No speaker labels: captions read "Family".
- The same MediaStream and AudioContext feed the VAD; getUserMedia is never called twice
  (iOS mutes the earlier track).
- Runtime and VAD assets are self-hosted from the build, since the CSP blocks CDN code.

## 10. Listen lifecycle

States: off → connecting → listening ⇄ reconnecting → failed.

| Event | Action | Owner half | Guest half |
|---|---|---|---|
| Socket closes, does not open within 10 s, or (nunchi-ears) three ping intervals pass without a message | reconnect after 1, 2, 4, 8, 8 s, then `failed`; audio during the gap is dropped | "Reconnecting…" | indicator stops saying 듣고 있어요 |
| `auth` error or a failed token mint | `failed`, open Settings | cause | 잠시만 기다려 주세요 |
| `replaced` | `off` | "Listening moved to another device" | — |
| Track `mute`/`ended`, AudioContext `interrupted`/`suspended`, page hidden | pause (keep session and names) | "Paused, tap to resume" | 일시 정지됨 |
| Tap to resume | `resume()` the context, reconnect with the same settings | — | — |

The indicator shows 듣고 있어요 only in `listening`, and the seam shows the engine host
while Listen is on.

## 11. Pairing, Settings and CSP

- The QR code or link opens `https://nunchi-app.github.io/nunchi/#ears=<wss-url>&token=<t>`.
  The PWA clears the hash and opens Settings prefilled, showing the host. Nothing changes
  until the owner presses Save, and Listen never starts on its own. Only `wss:` URLs with
  no credentials or query are accepted. The same link can be pasted into a "Pairing link"
  field (iOS home-screen apps and Safari keep separate storage).
- Settings → Listening: engine (Off / nunchi-ears in increment 1), pairing link or URL and
  token, "I speak", people at the table (default 5).
- CSP (all engines): `connect-src https: wss:`. The AudioWorklet is a same-origin file in
  `public/` (never inlined as `data:`). A test asserts the directives of the production
  build.
- Privacy: transcripts persist like typed turns until Clear; audio is never stored.

## 12. Earbuds mode (increment 4, agreed for later)

The owner and a family member each wear one earbud. Korean speech is spoken to the owner
in English or Turkish; the owner's speech is spoken to the family member in Korean **in the
owner's own voice**. Notes:
- Output side: Web Audio `StereoPannerNode`, owner's language on one channel and Korean on
  the other, so one earbud each from one phone.
- Voice: system TTS first; then the owner's cloned voice on nunchi-ears (XTTS-v2, F5-TTS or
  OpenVoice; RVC for a closer match). Clone only the owner's voice, with consent, and label
  synthetic speech.
- Speak only final translations; mute the mic path while speaking if the earbud leaks.

## 13. Stress-test resolutions (2026-11-29)

Four reviewers: zoom-out, architecture, implementation readiness, speech engineering.

| Finding | Decision |
|---|---|
| Latency goal contradicted its own numbers; the serial queue can fall behind | Goal restated (§1.4), measured end to end; same-speaker coalescing; concurrency 2 as a measured fallback (§5) |
| Display of partials and finals undefined; live captions vs `renderAll` | Display table and separate live area (§5) |
| Segment → Message contract, id collisions, lost fields, orphan partials | Adapter keys, `drop` event, contract, `speaker`/`lang` carried and persisted (§4, §5) |
| Speaker names lost or misattributed across reconnects | Clusters per server process, speakerKey with session, persisted name map (§6) |
| Two speakers inside one VAD segment | Turn split with sherpa-onnx diarization (§8.3) |
| Unreliable language on short utterances flips the direction | Two-language default, one-pass restricted detection, dual decode, Hangul checks, speaker prior, role from the owner cluster (§4, §8.5) |
| Partials block finals on the GPU | Priority worker, partial spacing, speculative final (§8.4) |
| CAM++ greedy clustering multiplies speakers | Duration gates, two thresholds, exemplars, cap, merge event (§8.7) |
| Capture settings, resampling, iOS interruptions | Processing off, native rate, soxr on the server, lifecycle table (§8.1, §10) |
| Pairing link could redirect the microphone; tunnel exposure | Prefill + explicit Save; server hardening (§7, §11) |
| Too much shipped at once | Increments (§2) |
| Tag format breaks echo stripping; names can break tags | Regex, rule 1, name cleaning (§6) |
| CSP blocks `wss:` and CDN assets | One CSP section, self-hosted assets, build test (§11, §9) |
| whisper-base too weak for far-field Korean | Spike first; whisper-small default; CER gate (§9) |
| Hallucination guard too narrow and too blunt | Combined rules (§8.6) |
| Privacy wording contradicted persistence | Stated (§11) |
| Reviewer suggested dropping QR and Cloudflare | Kept by the owner's choice; Cloudflare quick tunnel + QR each dinner, token stable |
