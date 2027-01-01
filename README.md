# Nunchi · 눈치

**A live, context-aware translator for face-to-face conversations on one shared phone.**
Try it: **https://nunchi-app.github.io/nunchi/**

*Nunchi* (눈치) is the Korean art of sensing the room: reading context, mood and what is
left unsaid. Nunchi puts one phone flat on the table between two people who don't share
a language. Each person gets half of the screen, in their own language, and an LLM
translates every message with the whole conversation in mind.

It was built for dinner with a partner's Korean-speaking parents, where a word-by-word
translator falls short: it forgets who "he" is, calls your partner's mother 당신, and
answers your questions instead of passing them on.

<p align="center"><img src="public/icon-512.png" width="96" alt="Nunchi icon: an eye, half celadon, half persimmon"></p>

## What it does

- **Split table view.** The person across the table reads the top half upright, because it is rotated 180°.
- **Whoever writes holds the bottom.** The phone keyboard always opens at the physical
  bottom of the phone. To reply, the other person taps **답장하기 / Reply**, the halves
  swap, and they turn the phone toward themselves. No upside-down typing.
- **Keeps context.** Recent turns go to the model as real examples, so pronouns, names,
  topics and politeness stay consistent.
- **Gets register right.** A short *scene* note ("dinner with a friend's family")
  plus per-language rules: Korean honorifics (-시-, 드시다, 어머님/아버님, humble 저희),
  never 당신. Turkish *sen/siz* follows the speaker's level.
- **Feels instant.** The translation streams in as it is generated.
- **Guest side is fully localized.** The Korean half shows no English. If the phone's
  keyboard is still on Latin letters, it reminds the guest to switch to Hangul.
- **Errors go to the person who can fix them.** The owner sees "API key rejected".
  The guest only sees 잠시만 기다려 주세요 ("one moment, please").
- **Private by design.** There is no server, no account and no analytics. Your API key
  stays on your phone.

- **Listen mode.** Leave the phone on the table and tap the microphone: everyone's speech is
  captioned live on both halves with the speaker's name, and translated while people are still
  talking. Your own English or Turkish speech appears in Korean on the family's half. It runs on
  your own Mac or, with your own key, in the cloud. See [Listen mode](#listen-mode).
- **Words and names.** List the names and words your table uses (`Minji = 민지`, `냄새 = smell`).
  Every speech engine and the translator get the list, which helps them hear names right and
  write them the same way every time.

- **Second phone.** A family member can read along on their own phone after scanning a code.
  See [Second phone](#second-phone).

UI in English, Turkish and Korean. Spoken output is on the [roadmap](#roadmap).

## Use it

1. Open **https://nunchi-app.github.io/nunchi/** in your phone's browser. Optionally add
   it to your home screen with *Share → Add to Home Screen*.
2. Paste an API key. [DeepSeek](https://platform.deepseek.com/api_keys) is the default.
   Any OpenAI-compatible API works; see Settings → Advanced.
3. Choose **your language** and **their language**, and write a one-line **scene**.
   Example: "Dinner with a friend's family."
4. Under **Words and names**, put one name or word per line, with `=` between the ways it is
   written or said. Example: `Alex = 알렉스`.
5. Put the phone on the table and start typing.

**Tips**
- Enable a **Korean keyboard** on your phone before dinner. iOS: *Settings → General →
  Keyboard → Keyboards*. Android: *Gboard → Languages*.
- To talk instead of type, use [Listen mode](#listen-mode), or the keyboard's dictation mic
  for a single message.
- Text too small for someone across the table? Settings → Text size.

## Listen mode

Listen mode turns the phone into a captioner for the whole table, like captioning glasses. It needs a
speech engine. Your translation provider (DeepSeek by default) translates with every engine.

| Engine | Where speech is recognised | Cost | Status |
|---|---|---|---|
| **nunchi-ears** (default) | your own Mac (Apple Silicon) | free | used in real conversations |
| **Soniox** (cloud) | Soniox servers (US, EU or Japan) | your own key, about $0.12 per hour | built, not yet tried against the live service |
| **Deepgram** (cloud) | Deepgram servers (US) | your own key; new accounts get $200 of free credit, then about $0.47 per hour | built, not yet tried against the live service |

The phone sends 16 kHz audio to every engine: about 115 MB per hour of listening on mobile data.

### With nunchi-ears (your Mac)

[nunchi-ears](https://github.com/nunchi-app/nunchi-ears) is a small open-source server you run on your
own Mac. It uses Whisper large-v3-turbo for speech, finds out who is speaking, and tells Korean from
English or Turkish on every sentence. There is no paid speech API, and audio never leaves your Mac.

1. On the Mac: install [nunchi-ears](https://github.com/nunchi-app/nunchi-ears) and
   `brew install cloudflared`, then run `nunchi-ears`. It starts a free Cloudflare tunnel and prints
   a QR code.
2. On the phone: scan the QR code. Settings opens with the address and token filled in. Check the
   address and press **Save**. Nothing changes until you do.
3. Set **People at the table**. Nunchi will not invent more speakers than this.

Only nunchi-ears can remember voices and record:
- **Voice memory.** When you name a speaker, you can tick "Remember this voice on this Mac". Ask them
  first. Only a voice fingerprint (numbers, not audio) is kept, on your Mac, and the person is recognised
  by name in later sessions. Forget a voice from its label or from Settings.
- **Recording.** `nunchi-ears --record` keeps the session's audio and captions on the Mac, for
  measuring the engine later. Both halves then show a recording mark, so everyone can see it. Ask
  everyone at the table first.

### With Soniox or Deepgram (cloud)

For when the Mac is not with you. Settings → **Engine** → *Soniox (cloud)* or *Deepgram (cloud)*,
paste your own key from that service, and press **Save**. While you listen, the audio and your word
list go to that service; Soniox also gets the scene text, Deepgram does not. Your Soniox key goes only
to Soniox, to get a 60-second single-use key for each start; your Deepgram key goes only to
`api.deepgram.com`. Speakers are told apart within one listening session, not across sessions.

### What you see

Tap the microphone on the line between the halves. Your half shows "Listening"; the family's half shows
듣고 있어요, so they know.

- Every line shows its speaker ("Speaker 2") on both halves, with a colour per speaker.
- While someone is talking, each half shows a live translation in its reader's language, with what was
  said in small letters underneath. When the sentence ends, the final translation replaces it.
- Tap a speaker's label on your half to name them ("Baba"). The name is used in translations too.
- Your own English or Turkish speech goes to the family's half in Korean.

Measured on an M3 MacBook through the Cloudflare tunnel on 2026-11-29 (spoken test clip, two Korean
voices and one English): end of speech to translation p50 ≈ 2.5 s, p95 ≈ 2.8 s. Since then Whisper got
about three times faster on the Mac and translations show while people are still talking; the whole
path has not been measured again. A busy Mac is slower.

Known limits (being worked on):
- Soniox, Deepgram and Words and names have not been tried in a real conversation yet.
- Unusual names can be misheard. Add them to Words and names.
- A sentence with a long pause can arrive in two parts.
- With nunchi-ears, a new voice gets a label after one line with 2 s of speech (1 s when People at the
  table is 2). Until then, a person who only says short lines may show no speaker.
- One person can occasionally get two labels; give both the same name. Nunchi never merges two labels
  on its own, because putting two people under one label would be worse.
- iOS stops the microphone when the screen locks: Nunchi keeps the screen on and pauses if it is
  interrupted.

## Second phone

A family member can follow the conversation on their own phone, upright and in large letters, instead of
reading half of yours. It needs a paired [nunchi-ears](https://github.com/nunchi-app/nunchi-ears) that is
running, also when you only type.

1. Tap the phone button on the line between the halves. A QR code appears.
2. They scan it with their camera. Their half opens in their language, with nothing to install or type.
3. **End for everyone** closes it. It also closes by itself after 12 hours.

They see only what is said after you open it. For now the second phone is for reading; typing on it is
[next](#roadmap). It has been tried in a desktop browser with the real relay, not yet on real phones.

## Privacy and security

- Your keys and conversation are stored only in this browser (`localStorage`). The
  translation key is sent only to the base URL in Settings, and only when translating.
- Listening: with nunchi-ears, audio goes only to your own Mac (through its Cloudflare tunnel)
  and is never stored unless you start it with `--record`. With Soniox or Deepgram, audio and
  the word list go to that service while you listen, and its key goes only to that service. Nunchi
  opts out of Deepgram's model improvement program, so Deepgram does not keep the audio for training.
  Transcripts stay in this browser like typed messages.
- Second phone: the phones seal every message (AES-256-GCM) with a key that is only in the QR code, so your
  Mac and its tunnel pass on messages they cannot read. The other phone gets no API key and stores nothing
  after its tab is closed. Anyone who has the code or link can read along until you end it.
- Remembered voices are fingerprints (numbers, not audio), kept only on your Mac, and only for
  people you named and ticked after asking them.
- If you change the API host, you have to enter a key again. The old key is never sent to a new host.
- The production build ships a strict Content Security Policy. All text is rendered as
  plain text, never as HTML.
- The official build is served from `nunchi-app.github.io`, an origin that hosts nothing else.
- **If you deploy your own copy:** `localStorage` is shared by everything on the same
  origin. On `https://<you>.github.io/nunchi/`, every other GitHub Pages site under
  `<you>.github.io` could read a stored key. Deploy where the origin hosts nothing else:
  a dedicated GitHub org or user, a custom subdomain, or a per-project host such as
  Cloudflare Pages.

## Providers

| Provider | Base URL | Model |
|---|---|---|
| DeepSeek (default) | `https://api.deepseek.com` | `deepseek-chat` |
| OpenAI | `https://api.openai.com/v1` | a fast chat model |
| Any OpenAI-compatible API | its URL, including the version path | a non-thinking chat model |

Only `https://` URLs are accepted. For a local model, put it behind an https tunnel, or
run the dev build and relax the check.

## Run your own copy

```bash
npm install
npm run dev          # http://localhost:5173
npm test             # unit + DOM integration tests
npm run build        # static site in dist/
```

The workflow in `.github/workflows/deploy.yml` tests every push and pull request. It
deploys `main` to GitHub Pages only when the repository variable `PAGES_ENABLED` is
`true`. To turn it on: *Settings → Pages → Source: GitHub Actions*, then add the variable.
Read the origin note above first.

Live checks against the real API (politeness, translating questions instead of
answering them, context carry-over) are skipped unless a key is set:

```bash
DEEPSEEK_API_KEY=sk-... npm run test:live
```

To try the listen screens without a Mac, a microphone or a key, run `npm run dev` and open
`/?demo`: a scripted dinner with canned translations (development builds only). The run with
real nunchi-ears and DeepSeek on a Mac is described at the top of `src/listen/ears.live.test.ts`.

## Add a language

Add an entry to `src/core/languages.ts` with every UI string and a short `promptNotes`
line about register. A test fails if any string is missing. Please have a native speaker
review the copy.

## How it works

```
src/core/      prompt, SSE parser, streaming client, serial queue, storage, word list (no DOM)
src/listen/    microphone capture, speech engines (nunchi-ears, Soniox, Deepgram), live translation
src/ui/        panes, bubbles, settings and speaker dialogs, viewport + wake lock
src/app.ts     controller: state, actions, persistence
public/        capture worklet (16 kHz), icons, manifest
docs/designs/  concept briefs and designs (with stress-test resolutions), roadmap in architecture_research.md
```

Translations run one at a time, so each message sees the translation of the message
before it. The system prompt stays the same for the whole conversation. History is sent
as user/assistant pairs and trimmed in blocks of 10. This keeps the provider's prompt
cache warm.

## Roadmap

Done since the first release: Listen mode with nunchi-ears, voice memory, live translation while
people talk, Soniox and Deepgram as cloud engines, 16 kHz audio, and Words and names.
The full list with status is in [`docs/designs/architecture_research.md`](docs/designs/architecture_research.md).

- Try Soniox, Deepgram and Words and names in a real conversation
- Record the next dinner (with everyone's agreement), then compare engines offline on the same
  audio: Whisper, Soniox and Deepgram with the bench in nunchi-ears, and later a streaming model
- A phone-only engine, for listening without a Mac or a cloud speech key. See the
  [TinyASR evaluation for browsers, Mac and PC](docs/designs/tinyasr_evaluation.md).
- Spoken output to earbuds, in your own voice
- Typing on the [second phone](#second-phone), after trying it on real phones; [design](docs/designs/two_phone_design_draft.md)
- More UI languages (contributions welcome)

## License

[Apache-2.0](LICENSE)
