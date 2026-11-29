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
- **Gets register right.** A short *scene* note ("dinner with my partner's parents")
  plus per-language rules: Korean honorifics (-시-, 드시다, 어머님/아버님, humble 저희),
  never 당신. Turkish *sen/siz* follows the speaker's level.
- **Feels instant.** The translation streams in as it is generated.
- **Guest side is fully localized.** The Korean half shows no English. If the phone's
  keyboard is still on Latin letters, it reminds the guest to switch to Hangul.
- **Errors go to the person who can fix them.** The owner sees "API key rejected".
  The guest only sees 잠시만 기다려 주세요 ("one moment, please").
- **Private by design.** There is no server, no account and no analytics. Your API key
  stays on your phone.

v1 is text only, with English, Turkish and Korean UI. Voice and two-phone mode are on the [roadmap](#roadmap).

## Use it

1. Open **https://nunchi-app.github.io/nunchi/** in your phone's browser. Optionally add
   it to your home screen with *Share → Add to Home Screen*.
2. Paste an API key. [DeepSeek](https://platform.deepseek.com/api_keys) is the default.
   Any OpenAI-compatible API works; see Settings → Advanced.
3. Choose **your language** and **their language**, and write a one-line **scene**.
   Example: "Dinner with my partner's parents. Names: Necmi = 네즈미".
4. Put the phone on the table and start typing.

**Tips**
- Enable a **Korean keyboard** on your phone before dinner. iOS: *Settings → General →
  Keyboard → Keyboards*. Android: *Gboard → Languages*.
- The keyboard's **dictation mic** works as voice input until voice lands in Nunchi.
- Text too small for someone across the table? Settings → Text size.

## Privacy and security

- Your key and conversation are stored only in this browser (`localStorage`). The key
  is sent only to the base URL in Settings, and only when translating.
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

## Add a language

Add an entry to `src/core/languages.ts` with every UI string and a short `promptNotes`
line about register. A test fails if any string is missing. Please have a native speaker
review the copy.

## How it works

```
src/core/      prompt, SSE parser, streaming client, serial queue, storage (no DOM)
src/ui/        panes, bubbles, settings dialog, viewport + wake lock
src/app.ts     controller: state, actions, persistence
docs/designs/  concept brief and design (with stress-test resolutions)
```

Translations run one at a time, so each message sees the translation of the message
before it. The system prompt stays the same for the whole conversation. History is sent
as user/assistant pairs and trimmed in blocks of 10. This keeps the provider's prompt
cache warm.

## Roadmap

- Voice in and out
- Two-phone mode (each person on their own phone)
- More UI languages (contributions welcome)

## License

[Apache-2.0](LICENSE)
