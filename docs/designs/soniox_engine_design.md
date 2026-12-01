# Soniox engine — design

Status: draft, 2026-12-01. Roadmap item 5 (`architecture_research.md`), v2 increment 2. Owner's decisions:
cloud only as an option, the default engine stays nunchi-ears; Soniox is for other users and for times
without the Mac (outside with friends). API facts below were read from docs.soniox.com on 2026-12-01.

## 1. Scope

A second `ListenEngine` that streams the phone's microphone straight to Soniox real-time speech-to-text
and turns its tokens into the same `Segment`s nunchi-ears sends. Everything after the engine (routing by
language, speaker chips, DeepSeek live and final translation, coalescing) is unchanged.

Not in this increment:
- Soniox's own translation (`translation: two_way`). DeepSeek keeps translating, so context, honorifics
  and names behave the same for both engines; Soniox translation can be tried later for latency.
- Voice memory (Soniox speaker ids are per stream). The remember box stays hidden (no `control`).
- Sending less audio (16 kHz or Opus). Both engines send 48 kHz PCM today: about 96 KB/s, ~350 MB per
  hour of listening on mobile data. A separate change; done 2026-12-01: the capture worklet low-passes and
  decimates to 16 kHz, so both engines now get about 32 KB/s, ~115 MB per hour.

## 2. Key handling (BYOK, no backend)

Nunchi has no server, so the Soniox API key lives on the phone like the DeepSeek key (localStorage, a
password field in Settings, printable ASCII). Soniox says a long-lived key must not go into a WebSocket
from a browser, and from 15 January 2027 the `api_key` config field is refused. So each Listen start:

1. `POST https://api.soniox.com/v1/auth/temporary-api-key` with `Authorization: Bearer <key>`,
   body `{"usage_type": "transcribe_websocket", "expires_in_seconds": 60, "single_use": true}`;
   response `{"api_key": "snx_temp_…", "expires_at": "…"}`. CORS allows browser origins
   (checked: `access-control-allow-origin: *` on the preflight and on a 401).
2. `new WebSocket("wss://stt-rt.soniox.com/transcribe-websocket", ["soniox-api-key", tempKey])`.

The long-lived key goes only to api.soniox.com over HTTPS; the stream uses a single-use key. A 401/403
from step 1 is an `auth` error (the owner fixes the key in Settings); a network failure is `connect`.

## 3. Stream

First (text) message:

```json
{ "model": "stt-rt-v6", "audio_format": "pcm_s16le", "sample_rate": <input rate>, "num_channels": 1,
  "language_hints": <allowedLanguages>, "enable_language_identification": true,
  "enable_speaker_diarization": true, "enable_endpoint_detection": true, "max_endpoint_delay_ms": 1000,
  "context": { "text": <scene, trimmed, if any> } }
```

Then binary Int16 frames as the AudioWorklet delivers them. Stop: send an empty text frame `""`, close the
socket after the `finished` response or 2 s, whichever is first. Audio is continuous while listening, so no
keepalive is needed; pausing stops the stream as today.

`max_endpoint_delay_ms` 1000 (docs: 500–3000, default 2000) for conversational turns; Soniox notes that
endpointing lowers diarization accuracy, so this is a constant to tune on real use.

## 4. Tokens → segments

Each response carries `tokens` (`text`, `is_final`, `speaker`, `language`, …). Final tokens never change
and arrive once; non-final tokens are a provisional tail that each response replaces.

The engine keeps one open utterance: its final text, its speaker, a per-language character count, and the
latest non-final tail.

- A final token whose `speaker` differs from the open utterance's (both set) closes the open utterance
  (final segment) and starts a new one.
- `<end>` (endpoint) closes the open utterance. `<fin>` is ignored.
- After each response with any text, the open utterance is emitted as a partial: text = finals + tail.
- Closing emits `final: true` with the finals only; an utterance with no final text is dropped
  (`{type: 'drop', key}` if a partial was shown).
- Utterance language = the language with the most characters among its tokens (final and tail); if Soniox
  gives none, the first allowed language.
- Keys: `soniox:${conn}:${n}` per utterance; speakers `soniox:${conn}:${speaker}` where `conn` is a counter
  per connection (speaker ids restart on each stream). `role` is always `null`.

## 5. Errors

Error responses carry `error_type`: `unauthenticated`, `permission_denied`, `temp_api_key_session_expired`,
`organization_balance_exhausted` → `auth`; everything else (`limit_exceeded`,
`max_concurrent_connections_reached`, `max_duration_reached`, …) → `engine`, with the message as detail.
A socket close without `finished` while listening → `stopped` (the controller reconnects with backoff and a
new temporary key, as for nunchi-ears).

## 6. Settings and UI

- Engine select: "Off", "nunchi-ears (your Mac)", "Soniox (cloud)". Soniox shows one field, "Soniox API
  key", and the line "Audio goes to Soniox's servers (US, EU or Japan) while listening. You pay Soniox for
  usage (about $0.12 per hour)." nunchi-ears fields are hidden when Soniox is chosen and vice versa.
- Validation: Soniox chosen → key required, printable ASCII, ≤ 200 characters.
- Status line on the owner's half: "Listening · Soniox".
- CSP already allows `https:` and `wss:`.

## 7. Tests

- Unit: token stream → segments (finals + tail partials, `<end>`, speaker change, empty utterance drop,
  language majority, keys per connection); temporary key request (body, auth header, 401 → auth, network
  → connect); config message; stop sends `""`; error mapping; with a fake fetch and fake socket class.
- App: choosing Soniox in Settings, validation, the engine created with the key, status line.
- Live (opt-in, like `ears.live.test.ts`): with `SONIOX_API_KEY`, stream the TTS dinner clip and check
  sides and speakers. Needs the owner's key; not run in CI.

## 8. Review resolutions (2026-12-01) — override §2–§6 where they differ

| # | Finding | Resolution |
|---|---|---|
| 1 | `start()` is synchronous; a failed key fetch emitting only `error: connect` leaves Listen "connecting" forever; `stop()` during the fetch would open a socket nobody owns; `listening` on open resets the backoff, so a server that refuses every stream reconnects forever | The fetch has a 10 s timeout and an AbortController that `stop()` aborts; after the fetch the engine checks it was not stopped before opening the socket. A failure emits its `error` and then `state: stopped`. Audio is sent from the moment the socket opens (Soniox only answers once audio flows), but `state: listening` is emitted on the first response without an error, so a stream refused right away never resets the backoff. |
| 2 | Tokens arriving during the 2 s stop wait would add captions or messages after Listen is off; a server close while listening left Listen stuck | `stop()` first emits the open utterance synchronously (final with its final text, or `drop`), then ignores everything, sends `""` and closes. Any close not caused by `stop()` emits `state: stopped`. |
| 3 | Token handling under-specified: `<end>`/`<fin>` text, tokens after `<end>`, a non-final tail from another speaker | Tokens are processed in order. `<end>` and `<fin>` are never text and never counted; `<end>` closes the open utterance, and later tokens open the next one. An utterance without a speaker takes the first speaker it sees. Tail tokens of a **different** speaker are not shown until they become final (they then open the next utterance), so a caption never shows one person's words under another's chip. Every response replaces the tail (empty if none). |
| 4 | Keys restart per engine instance and per page load, so a stored name could attach to someone else after a reload | Keys use a page-load prefix and a module counter: `soniox:<page><n>:u<k>` per utterance, `soniox:<page><n>:<speaker>` per speaker (the plain speaker id keeps "Speaker 2" labels). |
| 5 | Soniox may return a language outside the allowed set; the language could flip between the last partial and the final | A language outside the allowed set becomes the previous utterance's language (else the family language). Partials use the majority over finals + shown tail; once an utterance has 8 or more final characters, partials use the finals' majority only, as the final does. Soniox codes (`ko`, `en`, `tr`) equal the app's. |
| 6 | `temp_api_key_session_expired` as `auth` would stop Listen for a transient condition; an error with the socket left open would never reconnect | After any error response the engine closes and emits `stopped` unless the error halts. `temp_api_key_session_expired` → reconnect with a fresh key. `unauthenticated`, `permission_denied` → `auth`. `organization_balance_exhausted`, `limit_exceeded`, `max_concurrent_connections_reached`, `max_duration_reached` → a new error kind `quota` that halts with "Soniox stopped: check your Soniox balance and limits." Others → `engine`, then reconnect. |
| 7 | Settings type, sanitizing, validation, listening fields, `LISTENING_FIELDS`, `createEngine` were not in the plan | `ListenEngineKind` gains `'soniox'`; `Settings.sonioxKey` (default `''`, sanitized like the DeepSeek key, ≤ 200); `validateSettings` requires it when Soniox is chosen (field `sonioxKey`); the listening fields read/fill it and show only the fields of the chosen engine (the table-size field is hidden for Soniox, which has no speaker limit); `LISTENING_FIELDS` includes `sonioxKey`; `createEngine` switches on the engine. |
| 8 | Status line showed "Listening · "; the help text claimed audio stays on the Mac; the scene goes to Soniox; remembered voices from nunchi-ears stayed listed after switching | The owner's status line names "Soniox"; the help line depends on the engine and says that audio and the scene text go to Soniox; switching engine clears the remembered-voices list. |
