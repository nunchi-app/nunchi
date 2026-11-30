# Voice memory — design

Status: draft, 2026-11-30. The owner's idea after the second test: a person named once is recognised in later
sessions. Rules agreed in `architecture_research.md` ("Voice memory: rules it must keep"): per person and
explicit, numbers not audio, names on the Mac, forgetting in one tap or one command, stricter matching for
remembered voices, no change for engines without memory.

## 1. Today

- nunchi-ears clusters voices per process (`SpeakerRegistry`, CAM++ exemplars, labels `1`, `2`, …). Everything
  is forgotten when the server stops.
- The PWA keys speakers as `${session}:${label}` and keeps names in the phone's localStorage. A new server
  process has a new session, so names are lost; another phone never had them.
- The protocol already has a `speakers` event, `{merge: {old: new}}`, which moves a name to a new label.

## 2. What is stored (ears)

`~/.config/nunchi-ears/voices.json`, mode 0600 (same directory as the token), written atomically
(temp file + rename):

```json
{ "version": 1,
  "voices": [ { "id": "v1", "name": "Yebin", "exemplars": ["<base64 float32>", "…"],
                "votes": { "ko": 12, "en": 5 }, "created": "2026-11-30T21:40:00", "updated": "…" } ] }
```

- Only CAM++ embeddings (at most `MAX_EXEMPLARS` = 30, the ones the cluster already keeps) and language
  votes. No audio, no text.
- Loaded at start; saved when a voice is remembered, renamed or forgotten, and when a connection closes
  (new exemplars learned during the session).
- `nunchi-ears --forget-voices` deletes the file and exits. The banner says how many voices are remembered.

## 3. Matching

- Remembered voices are registry clusters with stable labels `v1`, `v2`, … next to the session's `1`, `2`, ….
- A remembered voice is joined only at `REMEMBERED_JOIN = 0.65` (session voices: `JOIN = 0.55`), so a new
  guest is not taken for a remembered relative; tune on the recorded dinner.
- Learning, votes and the owner role work as for session voices; a remembered owner is known from the first
  line.

## 4. Protocol (v1, additive)

Client → server, after `ready`:

| Message | Effect |
|---|---|
| `{"type":"remember","speaker":"2","name":"Yebin"}` | Session cluster `2` becomes remembered voice `vN` with that name; saved; server emits `speakers {merge: {"2": "vN"}}` so the PWA moves the label. Remembering a label that is already `v…` just renames. |
| `{"type":"rename","speaker":"v1","name":"…"}` | Renames a remembered voice; saved. |
| `{"type":"forget","speaker":"v1"}` | Deletes the voice from the file; the cluster stays for this session under a new session label (`speakers` merge `v1 → n`), so the conversation keeps working. |

Server → client:

- `ready` gains `"voices": [{"id": "v1", "name": "Yebin"}]` (only when some are remembered).
- `segment` of a remembered voice carries `"name"`.
- Names are trimmed, 1–24 characters, no control characters (same rule as the PWA's `cleanSpeakerName`).
  Unknown labels → `bad_request`-free ignore with a log line (a stale tap must not close the stream).

## 5. PWA

- Speaker keys: a remembered voice's key is `ears:${id}` (no session), so it is the same across server
  restarts; session voices keep `${session}:${label}`.
- Names: a segment's `name` wins over the phone's name for that key and is stored in the phone too.
- The speaker chip on the owner's half opens a small dialog instead of `window.prompt`: name field,
  "Remember this voice on this Mac" checkbox (with the line "Ask them first. Only a voice fingerprint is
  kept, on your Mac."), and for a remembered voice a "Forget this voice" button. The checkbox is shown only
  when the engine is nunchi-ears.
- `ListenEngine` gains an optional `control(message)`; `EarsEngine` sends it on the socket when ready.
  Soniox (later) has no `control`, so the checkbox is hidden.
- Settings lists remembered voices from `ready.voices` with a Forget button each.

## 6. Tests

- ears: storage round trip (mode 0600, atomic write, version check), remember/rename/forget messages, the
  merge event, `REMEMBERED_JOIN`, learning saved on close, `--forget-voices`, names validated, unknown
  labels ignored.
- PWA: chip dialog (remember, rename, forget), keys `ears:v1` across a new session, `segment.name` wins,
  checkbox hidden for engines without `control`, Settings list.
- Live (opt-in): two sessions in a row with the same synthetic voice → the second session labels it with the
  remembered name.

## 7. Risks

- A relative with a similar voice is labelled with a remembered name: the stricter threshold and the
  recorded dinner tune it; renaming or forgetting fixes it in one tap.
- The file is biometric data on the owner's Mac: mode 0600, never uploaded, deleted by one command, and the
  README says so.

## 8. Review resolutions (2026-11-30) — these override §2–§5 where they differ

| # | Finding | Resolution |
|---|---|---|
| 1 | The stricter threshold did not apply: `assign()`'s "close enough" branch (score ≥ `NEW` 0.45) would still label a new guest as a remembered relative; `match()` had one threshold for all | Thresholds are per cluster. A remembered voice is joined only at ≥ `REMEMBERED_JOIN` (0.65) on every path (`assign` join, its close-enough branch, `match`); below that a remembered voice is never returned. `remember` is refused until the cluster has ≥ 10 s of speech or ≥ 5 exemplars; the dialog says "Not enough speech yet". |
| 2 | Remembered voices kept learning, so a non-consenting guest's embeddings could be saved under a relative; forget left the voice in RAM and a later save could re-persist it; `--forget-voices` raced a running server | **Remembered exemplars are frozen** at the moment of `remember` (no learning, no save on close). The file is written only on `remember`, `rename`, `forget`. `forget` deletes the voice from the file and marks its in-memory cluster session-only (`persist = false`), relabelled to a new session label. `--forget-voices` refuses while a server holds the lock file. An optional expiry is left for later. |
| 3 | Merge events would key `vN` per session; forget would move the name to a session label; stored names would outlive a forget; ids could be reused | `EarsEngine` keys `^v\d+$` as `ears:<id>`, all else as `${session}:<id>`. Remembered names are not stored on the phone: they come from the server's voices list (`ready.voices` and every ack) and `segment.name`. A merge whose target is a session label clears the name. Ids come from a persisted `next_id`, never reused. |
| 4 | Control messages ran on the event loop while the registry is used on the GPU worker; in-flight segments kept old labels; deleted labels could raise | Control messages are queued on the GPU worker, ordered with finals, and the `speakers` merge is emitted from there. The stream keeps an alias map (`2 → v3`) applied to every later emission. `role`, `prior`, `record_language` tolerate unknown labels. |
| 5 | Corrupt files, failed writes and two processes were unspecified | A file that fails to load or has a wrong version is renamed `voices.json.bad-<timestamp>` and never overwritten; each exemplar is validated (length = model dimension, finite) and bad voices are skipped. Writes: `os.open(tmp, 0o600)`, fsync, `os.replace`; directory 0700; one process holds `voices.lock` (flock) or the server starts without memory and says so. Every control message is answered with `{"type":"voices","voices":[…]}` or `{"type":"voices","error":"…"}`; the PWA shows "remembered" only after the answer. |
| 6 | An older server closes the stream on unknown message types; `ready.voices` only when non-empty cannot signal support | `ready` always carries `"voices": []` when the server supports memory; the PWA shows the checkbox only then. New message types are validated (string `speaker`, name 1–24 characters, no control characters); bad input is logged and ignored, never a `bad_request`. |
| 7 | A replaced phone could still send a control message; the new phone learns nothing | Control messages count only from the current connection. The voices list goes out on `ready` and on every change, so a new phone rebuilds its names. |
| 8 | Remembering the same person twice made two near-identical voices that block each other | On `remember`, a cluster scoring ≥ `JOIN` against an existing remembered voice is folded into it (the owner sees the existing name) instead of creating a new id. At most 20 remembered voices. |
