# Deepgram engine — design

Status: built 2026-12-02 (not yet tried with a real key). Decided 2026-12-02. Owner's decision the same day: add Deepgram as a second cloud option next to
Soniox (Soniox's API is on hold over its $10 minimum top-up; Deepgram gives new accounts $200 of credit
with no card). The default engine stays nunchi-ears. API facts below were read from developers.deepgram.com
and checked against api.deepgram.com on 2026-12-02.

## 1. Scope

A third `ListenEngine` that streams the phone's microphone to Deepgram Nova-3 real-time speech-to-text
(`language=multi`: Korean, English and Turkish in one stream, with speaker diarization) and turns its words
into the same `Segment`s the other engines send. Everything after the engine is unchanged.

The Soniox engine already solves the hard part (one open utterance, finals plus a replaced tail, speaker
changes, language majority, keys per page load and connection, stop and reconnect rules; see
`soniox_engine_design.md` §4 and §8). Deepgram reuses it: its words become the same tokens.

Not in this increment: the scene text (Deepgram has no free-text context; keyterms could come later),
voice memory (speaker ids are per stream, as with Soniox), a live opt-in test (needs the owner's key).

## 2. Shared cloud module (refactor, no behaviour change for Soniox)

Move out of `src/listen/soniox.ts` into a new `src/listen/cloud.ts`:

- `Token`, `TokenEvent`, `TokenStream` and their helpers, unchanged except: the constructor's prefix now
  includes the source (`soniox:<page><n>`, `deepgram:<page><n>`), so every key is `<prefix>:u<k>` and
  every speaker `<prefix>:<speaker>`; Soniox keys stay exactly as today. Emitted text (partial and final)
  has leading whitespace removed, so word tokens can carry a leading space.
- `PAGE`, the connection counter, `SocketLike`, `SocketCtor`, `halts()`.
- A base class `CloudEngine implements ListenEngine` holding the lifecycle both engines share today in
  `SonioxEngine`: `start` (frames sent only while the socket is open and not stopped), `stop` (abort a
  pending request, flush the open utterance synchronously, send the engine's end message if open, close
  after the server says it is finished or 2 s), message handling (ignore all but "finished" after stop),
  `listening` announcement, error handling (`error` event, close; halting kinds `auth`/`quota` never emit
  `stopped`), and close handling (any close not caused by stop or a halting error emits `stopped`).

  Each engine supplies:
  - `source` (`'soniox'` | `'deepgram'`);
  - `dial(input, options, signal)` → `{ url, protocols }` or `{ error: 'auth' | 'quota' | 'connect' }`
    (Soniox fetches its temporary key here, exactly as today);
  - `opened(socket, input, options)` (Soniox sends its config; Deepgram nothing);
  - `read(message)` → tokens, finished, an error `{ kind, detail }`, or nothing to do;
  - `endMessage` (Soniox `""`, Deepgram `{"type":"CloseStream"}`);
  - `announceOnOpen` (Soniox false: it waits for the first error-free response, design §8.1;
    Deepgram true: its handshake already checked the key, the parameters and the balance);
  - `unopened(signal)` → why a socket closed before it opened: an error kind, or none (Soniox: none, so
    it emits `stopped` as today).

`soniox.test.ts` must pass unchanged; it is the safety net for this refactor.

## 3. Deepgram connection

`new WebSocket(url, ['token', apiKey])`. A browser cannot set the `Authorization` header on a WebSocket;
Deepgram accepts the key as the `token` subprotocol (its browser SDK does this; checked: a handshake with
a fake key gets `401`, `dg-error: Invalid credentials` and the `token` subprotocol echoed). The temporary
token route (`/v1/auth/grant`) cannot be called from a browser (its CORS preflight fails), so the owner's
own key goes in the subprotocol, over TLS, only to api.deepgram.com. It is BYOK on the owner's own phone,
like the DeepSeek key.

URL: `wss://api.deepgram.com/v1/listen` with

| Parameter | Value | Why |
|---|---|---|
| `model` | `nova-3` | Korean, English and Turkish in the multilingual set |
| `language` | `multi` | code-switching in one stream |
| `language_hint` | each allowed language, repeated (`language_hint=ko&language_hint=en`) | bias, not restriction; an unsupported code fails the handshake with 400, and en, tr, ko are all supported |
| `encoding`, `sample_rate`, `channels` | `linear16`, the input rate (16000), `1` | the capture worklet's output |
| `interim_results` | `true` | partials; also required by `utterance_end_ms` |
| `mip_opt_out` | `true` | added 2026-12-21: by default Deepgram keeps audio to train its models, and these are guests' voices; opted out, it is kept only while the request runs. No effect on list prices since 2026-03-05 (Deepgram changelog) |
| `endpointing` | `100` | Deepgram's recommendation for code-switching; finalizes words quickly |
| `utterance_end_ms` | `1000` | closes an utterance after 1 s without words, like Soniox's 1 s endpoint |
| `diarize` | `true` | streaming diarization (v1); words get `speaker` |
| `punctuate` | `true` | sentences the translator can read |

Audio flows continuously while listening, so no KeepAlive is needed (Deepgram closes after about 10 s
without audio; pausing stops the stream as today).

## 4. Messages → tokens

- `Results`: words from `channel.alternatives[0].words`. Each word becomes one token: text
  `' ' + (punctuated_word ?? word)`, `final` = the message's `is_final`, `speaker` = `String(speaker + 1)`
  when `speaker` is a number (labels "Speaker 1", "Speaker 2" like Soniox), `language` = the word's
  `language` up to the first `-`, lower-case, when present. An interim message carries the whole provisional
  transcript since the last final, so it replaces the tail, as Soniox responses do. `speech_final` is
  ignored: with `endpointing=100` it would cut sentences at every short pause.
- `UtteranceEnd` with `last_word_end` not `-1` → an `<end>` token (closes the open utterance). `-1` means
  nothing new was spoken since the last close; ignored.
- `Metadata` → finished (the server sends it after CloseStream, then closes).
- `Error` (`{type, variant, description, message}`) → error kind `engine` with `description` as detail,
  then close; the controller reconnects with backoff.
- Anything else (e.g. `SpeechStarted`) is ignored.

## 5. Failures

- Handshake refused (socket closes before `open`): the browser cannot see the HTTP status, so `unopened`
  asks once: `POST https://api.deepgram.com/v1/listen?model=nova-3` with `Authorization: Token <key>`, an
  empty body, 10 s timeout, aborted by `stop()` (this route allows browser origins; an empty body is
  rejected with 400 and costs nothing). `401`/`403` → `auth` (halts: "Deepgram rejected the API key");
  `402` → `quota` (halts); anything else or a network failure → `connect` (then `stopped`, reconnect with
  backoff; the controller gives up after its backoff schedule).
- A close after `open` that `stop()` did not cause → `stopped` (reconnect), as Soniox.

## 6. Settings, status and strings

- `ListenEngineKind` gains `'deepgram'`; `Settings.deepgramKey` (default `''`, sanitized and validated
  like `sonioxKey`: required when Deepgram is chosen, printable ASCII, at most 200 characters; message
  "Paste your Deepgram API key."). The Soniox and Deepgram key checks share one table-driven function.
- Engine select: "Off", "nunchi-ears (your Mac)", "Soniox (cloud)", "Deepgram (cloud)". Deepgram shows one
  field, "Deepgram API key", and the help line "Audio goes to Deepgram servers (US) while listening; the
  scene text stays on this phone. New Deepgram accounts get 200 dollars of free credit, then about 0.47
  dollars per hour." The table-size field is hidden for both cloud engines.
- `LISTENING_FIELDS` includes `deepgramKey`; `createEngine` switches on the engine; the owner's status line
  says "Listening · Deepgram".
- Stop messages name the engine. Today a Soniox key error says "nunchi-ears rejected the token" (bug). New
  strings, with `{engine}` replaced by the cloud engine's name, in en, tr and ko:
  `cloudAuth` "{engine} rejected the API key. Check Settings.", `cloudConnect` "Can't reach {engine}. Check
  the internet connection.", `quota` becomes "{engine} stopped: check your {engine} balance and limits.".
  `ownerStatus` uses them when its source is a cloud engine name rather than a wss:// address.

## 7. Tests

- Unit, `deepgram.test.ts` with a fake socket class and fake fetch (the shape of `soniox.test.ts`): URL
  parameters and protocols; open → `listening`; interim → partial; final words accumulate; speaker change
  splits; `UtteranceEnd` closes (and `-1` does not); language majority and region suffix stripped;
  speaker `0` → key ending `:1`; stop sends CloseStream, flushes, ignores later results, closes on
  Metadata or after 2 s; `Error` → engine error then close then `stopped`; close after open → `stopped`;
  close before open → key check 401 → `auth` only, 402 → `quota` only, 400 or network → `connect` then
  `stopped`; stop during the key check emits nothing.
- `soniox.test.ts` unchanged and green.
- `present.test.ts`: cloud stop messages for Soniox and Deepgram; nunchi-ears messages unchanged.
- `storage.test.ts`: Deepgram key sanitizing and validation, engine `deepgram` kept on load.
- Live: by hand, with the owner's key in Settings.

## 8. Review resolutions (2026-12-02) — override §2–§7 where they differ

| # | Finding | Resolution |
|---|---|---|
| 1 | `announceOnOpen` would reset the controller's backoff on every accepted-then-dropped stream (the loop Soniox §8.1 fixed) | No `announceOnOpen` hook. Both engines announce `listening` on the first message that is not an error. |
| 2 | A socket that opens after `stop()` would still run `opened()` | The base `onopen` closes the socket and returns when the engine is stopped. After `stop()` the engine emits nothing (only "finished" is read, to close early). |
| 3 | A close or error not caused by `stop()` loses the open utterance's final words (also true for Soniox today) | The base flushes the token stream (final with its final text, or `drop`) before it emits `error` or `stopped`. |
| 4 | A key with characters a WebSocket subprotocol cannot carry makes `new WebSocket` throw inside an un-awaited promise: Listen stuck "connecting" | The Deepgram key must match `^[A-Za-z0-9._-]{1,200}$` (real keys are 40 hex characters), message "Paste your Deepgram API key.". The base wraps the socket constructor: a throw emits `error: connect` then `stopped`. |
| 5 | Korean/Turkish in `multi` and diarization with `multi` are documented, not yet seen live | Accepted risk: Deepgram's language table lists ko and tr for Nova-3 multilingual and its diarization page lists Nova streaming. The owner's first live use is the check; if Korean fails, the fallback is `language=<guest language>`. |
| 6 | `UtteranceEnd` can arrive while the last words are still interim, so the close would drop them | The Deepgram engine remembers the end time of the last final word. An `UtteranceEnd` whose `last_word_end` is later than that is deferred: the next final `Results` gets the `<end>` token right after its last word ending at or before `last_word_end`. Stop still flushes. |
| 7 | Trimming leading whitespace changes Soniox captions; emptiness checks ran on untrimmed text | Intended change: emitted text is trimmed at both ends, and the empty checks (`drop` vs final, no partial) use the trimmed text. One Soniox test with a leading-space token pins it. |
| 8 | 402 vs 400 order and price unverified | Price checked on deepgram.com/pricing 2026-12-02: Nova-3 multilingual streaming $0.0058/min + diarization $0.0020/min = $0.47/h (marked promo). If Deepgram checks the body before the balance, a drained account shows "Can't reach Deepgram" after the backoff runs out; acceptable, noted in code as a shortcut. |

Second review (implementation readiness), resolved by section 9:

| # | Finding | Resolution |
|---|---|---|
| 1 | listening-fields.ts not covered (`readEngine` would save Deepgram as Off) | §9 Part B lists every edit. |
| 2 | storage.ts: `SettingsError.field`, `sanitizeEngine`, defaults, sanitizer, table shape | §9 Part B gives the table. |
| 3 | storage.test.ts and prompt.test.ts literals, present.test.ts quota row break | §9 Part B updates them. |
| 4 | `SocketCtor` import in soniox.test.ts; constructors and deps unspecified | soniox.ts re-exports `SocketCtor` and `SonioxDeps`; signatures in §9. |
| 5 | `read()` input and output ambiguous; Soniox's empty-token response must still announce | Base parses with `parseMessage`; `read(message: Raw): Read`; any `tokens` result (even empty) announces. |
| 6 | `dial()` sync or async; the 10 s timeouts | `dial` takes the engine's `AbortController` and returns a Promise; each engine arms its own 10 s timer on that controller, as Soniox does today. |
| 7 | `unopened()` vs `stop()` | `onClose` awaits `unopened` before setting `stopped`, then returns if `stop()` ran meanwhile (signatures in §9). |
| 8, 9 | Where the strings live; Turkish and Korean text; Korean particle after the name | `ListenStop` gains `cloudAuth`, `cloudConnect`; all nine strings in §9, Korean written so no particle follows the name. |
| 10 | Trim semantics; no UI tests for Deepgram | §8 row 7; Part B adds app.voice.test.ts cases copied from the Soniox ones. |

## 9. Build plan

Two parts with separate files. Neither part commits. Code and comments in English. Keep functions small
(the repo gates complexity with crapper < 10 and duplication with dryer).

### Part A — engines (`src/listen/`)

Files: new `cloud.ts`, new `deepgram.ts`, new `deepgram.test.ts`, edit `soniox.ts`, add one test to
`soniox.test.ts`. Nothing else.

`cloud.ts` exports:

```ts
export type Raw = Record<string, unknown>;
export interface Token { readonly text: string; readonly final: boolean; readonly speaker?: string; readonly language?: string }
export type TokenEvent = { type: 'segment'; segment: Segment } | { type: 'drop'; key: string };
export class TokenStream {            // moved from soniox.ts
  constructor(prefix: string, allowed: readonly string[]); // prefix like 'soniox:k3x9a21'; keys `${prefix}:u${n}`, speakers `${prefix}:${speaker}`
  push(tokens: readonly Token[]): TokenEvent[];
  flush(): TokenEvent[];
}
export const PAGE: string;            // moved from soniox.ts
export function nextConnection(): number; // module counter, ++ per call
export interface SocketLike { ... }   // moved from soniox.ts, unchanged
export type SocketCtor = new (url: string, protocols: string[]) => SocketLike;
export interface CloudDeps { fetch?: typeof fetch; Socket?: SocketCtor; now?: () => number }
export type Dial = { url: string; protocols: string[] } | { error: 'auth' | 'quota' | 'connect' };
export type Read = { tokens: Token[] } | { finished: true } | { error: EngineErrorKind; detail: string } | null;
export const halts = (kind: EngineErrorKind): boolean => kind === 'auth' || kind === 'quota';
export abstract class CloudEngine implements ListenEngine {
  protected abstract readonly source: string;          // 'soniox' | 'deepgram'
  protected abstract readonly endMessage: string;      // sent on stop() when the socket is open
  protected readonly fetchImpl: typeof fetch;
  protected readonly Socket: SocketCtor;
  constructor(deps: CloudDeps = {});
  protected abstract dial(input: AudioInput, options: ListenOptions, abort: AbortController): Promise<Dial>;
  protected configure(socket: SocketLike, input: AudioInput, options: ListenOptions): void; // default: nothing
  protected abstract read(message: Raw): Read;
  protected unopened(abort: AbortController): Promise<EngineErrorKind | null>; // default: resolves null
  start(input, options, emit): void;
  stop(): void;
}
```

TokenStream change: `partial()` and `close()` build `text` with `.trim()`; the empty checks use that
trimmed text (an utterance whose finals trim to empty is dropped, or ignored if never shown).

CloudEngine behaviour (today's SonioxEngine lifecycle plus §8):
- `start`: reset `stopped`, `halting`, `listening`, `wasOpen`; new `AbortController`; new
  `TokenStream(`${source}:${PAGE}${nextConnection()}`, options.languages)`; frames are sent only while
  not stopped and the socket is open; then `void this.open(...)`: `await dial`, return if stopped, on
  `{error}` emit `error` and (unless it halts) `state: stopped`, else connect.
- connect: `new this.Socket(url, protocols)` inside try/catch (a throw: emit `error: connect` then
  `state: stopped`); `binaryType = 'arraybuffer'`; `onopen`: `wasOpen = true`, if stopped close and
  return, else `configure(...)`; `onmessage`: `parseMessage(data)` (from `./ears`), ignore null; when
  stopped only `{finished}` matters (close); else `{error}` → fail, `{finished}` → close, `{tokens}` →
  announce `listening` once, then emit the TokenStream events; null → nothing.
- fail: `halting = halts(kind)`; flush the TokenStream; emit `{type:'error', kind, detail}`; close.
- onClose (async): clear the close timer; forget the socket; return if stopped or halting;
  `kind = wasOpen ? null : await this.unopened(this.abort)`; return if stopped now; flush;
  if kind emit `error` with it; unless kind halts, emit `state: stopped`.
- stop: as SonioxEngine.stop today (return if stopped; set stopped; abort; flush; send `endMessage` if the
  socket is open; close after 2 s).

`soniox.ts`: `SonioxEngine extends CloudEngine`, constructor `(apiKey: string, context: string, deps: CloudDeps = {})`,
`source = 'soniox'`, `endMessage = ''`. `dial` = today's temporary key request (its 10 s timer aborts the
given controller) returning `{ url: WS_URL, protocols: ['soniox-api-key', key] }`. `configure` sends
today's config. `read`: `error_type` string → `{ error: errorKind(type), detail: error_message or '' }`;
`finished === true` → `{ finished: true }`; else `{ tokens: tokenList(message.tokens) }`. No `unopened`.
Keep `export type { SocketCtor } from './cloud'` and `export type SonioxDeps = CloudDeps`.
`soniox.test.ts` must pass with only one test added: a token `' How'` then `' are'` final, then `<end>`,
gives the final text `How are` (leading space trimmed).

`deepgram.ts`: `DeepgramEngine extends CloudEngine`, constructor `(apiKey: string, deps: CloudDeps = {})`,
`source = 'deepgram'`, `endMessage = JSON.stringify({ type: 'CloseStream' })`.
- `dial` (the controller creates one engine per connection, so no state to reset): resolve
  `{ url: listenUrl(input.sampleRate, options.languages), protocols: ['token', this.apiKey] }`.
  `listenUrl` builds `wss://api.deepgram.com/v1/listen?` with `URLSearchParams` in this order: model
  nova-3, language multi, one `language_hint` per language, encoding linear16, sample_rate, channels 1,
  interim_results true, endpointing 100, utterance_end_ms 1000, diarize true, punctuate true.
- `read`, by `message.type`:
  - `Results`: words = `channel.alternatives[0].words` (missing → []); token per word: text
    `' ' + (punctuated_word if a string, else word)`, final = `is_final === true`, speaker
    `String(speaker + 1)` when `speaker` is a number, language = `language.split('-')[0].toLowerCase()`
    when a string. Words without a string `word` are skipped. Interim → `{ tokens }`. Final → update
    `lastFinalEnd` to the largest numeric `end`; if `pendingEnd` is set, insert the token `{ text: '<end>',
    final: true }` after the words whose `end <= pendingEnd` and clear `pendingEnd`; `{ tokens }`.
  - `UtteranceEnd`: `last_word_end` not a number or `-1` → null; `<= lastFinalEnd` →
    `{ tokens: [{ text: '<end>', final: true }] }`; else set `pendingEnd = last_word_end`, return null.
  - `Metadata` → `{ finished: true }`.
  - `Error` → `{ error: 'engine', detail: description if a string, else message if a string, else '' }`.
  - anything else → null.
- `unopened(abort)`: 10 s timer aborts `abort`; `fetchImpl('https://api.deepgram.com/v1/listen?model=nova-3',
  { method: 'POST', headers: { Authorization: 'Token ' + apiKey, 'Content-Type': 'audio/wav' }, body: '',
  signal })`; 401 or 403 → 'auth'; 402 → 'quota'; other statuses → 'connect'; a throw → 'connect'.
  Comment: `// shortcut: if Deepgram checks the body before the balance, a drained account reads as connect; switch to its balance API if owners hit it`.

`deepgram.test.ts`: the cases of §7, with a FakeSocket like soniox.test.ts and `fetch` mocked.
Run `npx vitest run src/listen` until green.

### Part B — settings, status, strings, UI

Files: `src/core/types.ts`, `src/core/storage.ts`, `src/core/storage.test.ts`, `src/core/prompt.test.ts`,
`src/core/languages.ts`, `src/core/languages.test.ts`, `src/listen/present.ts`, `src/listen/present.test.ts`,
`src/ui/listening-fields.ts`, `src/app.ts`, `src/app.voice.test.ts`. Not `src/listen/cloud.ts`,
`deepgram.ts` or `soniox.ts` (Part A owns them; `app.ts` imports `DeepgramEngine` from
`./listen/deepgram`, constructor `(apiKey: string)`).

- `types.ts`: `ListenEngineKind = 'off' | 'ears' | 'soniox' | 'deepgram'`; `Settings.deepgramKey: string`
  after `sonioxKey`, doc: Deepgram API key (BYOK); sent only to api.deepgram.com as the stream's token.
- `storage.ts`: `DEFAULT_SETTINGS.deepgramKey = ''`; `SettingsError.field` adds `'deepgramKey'`;
  `sanitizeEngine` accepts `'deepgram'`; `sanitizeListening` adds `deepgramKey: sanitizeKey(...)`
  (rename `sanitizeSonioxKey` to `sanitizeKey`, same rule); replace `sonioxError` with one
  `cloudKeyError(next)` driven by
  `CLOUD_KEYS = [{ engine: 'soniox', field: 'sonioxKey', pattern: SENDABLE_KEY, message: 'Paste your Soniox API key.' }, { engine: 'deepgram', field: 'deepgramKey', pattern: /^[A-Za-z0-9._-]+$/, message: 'Paste your Deepgram API key.' }]`
  (key required, at most 200 characters, matches the pattern).
- `storage.test.ts`: `deepgramKey: ''` in the round-trip literal; Deepgram cases like the Soniox ones,
  plus a key with a quote or a space rejected and engine `deepgram` kept on load. `prompt.test.ts`:
  `deepgramKey: ''` in its Settings literal.
- `languages.ts`: `ListenStop` adds `'cloudAuth' | 'cloudConnect'`. Strings (`{engine}` stays literal):
  - en: cloudAuth `{engine} rejected the API key. Check Settings.`; cloudConnect `Can't reach {engine}. Check the internet connection.`; quota `{engine} stopped: check your {engine} balance and limits.`
  - tr: cloudAuth `{engine} API anahtarını reddetti. Ayarları kontrol edin.`; cloudConnect `{engine} hizmetine ulaşılamıyor. İnternet bağlantısını kontrol edin.`; quota `{engine} durdu: {engine} bakiyenizi ve limitlerinizi kontrol edin.`
  - ko: cloudAuth `{engine}: API 키가 거부되었어요. 설정을 확인해 주세요.`; cloudConnect `{engine}에 연결할 수 없어요. 인터넷 연결을 확인해 주세요.`; quota `{engine}: 사용이 중지되었어요. {engine} 잔액과 한도를 확인해 주세요.`
  `languages.test.ts`: add `cloudAuth`, `cloudConnect` to the checked keys.
- `present.ts`: `stopReason(detail, ui, source)`; `cloud = !source.startsWith('wss://')`; when cloud,
  `auth` → `cloudAuth`, `connect` (and unknown details) → `cloudConnect`; the chosen string has every
  `{engine}` replaced by `source`. `ownerStatus` passes its `url` argument as the source. nunchi-ears
  messages unchanged. `present.test.ts`: move the quota row to new cloud cases (Soniox and Deepgram:
  auth, connect, quota, unknown).
- `listening-fields.ts`: `ListeningSettings` adds `deepgramKey`; option `deepgram` labelled
  `Deepgram (cloud)` after Soniox; field `Deepgram API key` (password input, name `deepgramKey`) in a
  `settings__deepgram` block; help `Audio goes to Deepgram servers (US) while listening; the scene text stays on this phone. New Deepgram accounts get 200 dollars of free credit, then about 0.47 dollars per hour.`;
  `update` shows only the chosen engine's block and hides the table size for both cloud engines, help by
  engine; `inputs`, `fill`, `read` include `deepgramKey`; `readEngine` accepts `deepgram`.
- `app.ts`: `LISTENING_FIELDS` adds `deepgramKey`; `listenSource` returns `Soniox` or `Deepgram` for the
  cloud engines, else `earsUrl`; `createEngine` switches: soniox → `new SonioxEngine(key, scene)`,
  deepgram → `new DeepgramEngine(settings.deepgramKey)`, else ears.
- `app.voice.test.ts`: copy the three Soniox cases (fields and help, key required and focused, engine
  created and status line) for Deepgram; the engine case checks the socket URL starts with
  `wss://api.deepgram.com/v1/listen` and the protocols are `['token', key]`, and the status line reads
  `Listening · Deepgram`.

Run `npx vitest run src/core src/listen/present.test.ts src/ui` until green; `app.voice.test.ts` needs
Part A's `deepgram.ts`, so run it only if that file exists.

## 10. As built (2026-12-02)

- The OpenCode worker was unavailable (provider resets, model unavailable), so the main session wrote it.
- Two Soniox bugs fixed on the way, by the shared base: a key or connection error now names the engine
  instead of "nunchi-ears", and a server close or error keeps the sentence being spoken (flush first).
  A third: the default `fetch` was called as a method of the engine, which browsers reject ("Illegal
  invocation"); the base wraps it. Soniox had never run against the live service, so nobody had hit it.
- Word times are compared exactly (Deepgram's `last_word_end` is the last word's own `end`).
- `vite.config.ts` passes `--no-experimental-webstorage` to test workers: Node 25's own `localStorage` hid
  jsdom's and broke every app test locally (CI runs Node 22, which accepts the flag).
- Checked in a real headless Chrome against api.deepgram.com with a made-up key: the handshake is refused,
  the check request gets 401 through CORS, and the status line reads "Deepgram rejected the API key. Check
  Settings."
