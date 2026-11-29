# Nunchi Listen Mode: Concept Brief

Agreed with the owner on 2026-11-29. This supersedes the tiers in
[voice_v2_notes.md](voice_v2_notes.md); the design follows in `voice_design_draft.md`.

## Problem

Typing does not work at a real family dinner. Several people talk at once: brother,
father, mother. The owner wants something like captioning glasses: everyone who speaks
gets a caption with their name, shown in the owner's language. When the owner speaks
English or Turkish, the family should see it in Korean on their half. At the very least,
when the owner says nothing, they should still follow what the father is telling them.

## Agreed direction

| Decision | Choice |
|---|---|
| Speech recognition | Our own stack, built from open-source models, is the default: no paid speech API, and DeepSeek stays the only API, used for translation. **Soniox** is an opt-in engine for other users who prefer a hosted service (bring your own Soniox key; the browser mints a short-lived single-use key per session, and Soniox allows that call from browsers). |
| Engines | Three, all behind one engine interface in the PWA. **1. nunchi-ears:** a small server on the owner's Apple M3 Mac (16 GB), the owner's primary. **2. Phone-only:** runs in the browser, for when no Mac is available. **3. Soniox:** hosted, with speaker labels and language detection built in. The owner picks the engine in Settings. |
| Caption speed | **Hybrid.** The live transcript (and a draft translation where the engine can make one) appears while people speak. When the utterance ends, DeepSeek's context-aware translation replaces it (honorifics, names, pronouns). |
| Who is the owner | **By language.** English or Turkish speech is the owner: it is translated to Korean and shown on the guest half. Korean speech is family: it is translated into the owner's language and shown on the owner's half with the speaker's name. No push-to-talk. |
| Typing | Stays as it is in v1, as a fallback. |

## Scope

- One **Listen** switch with an always-visible "listening" indicator, so the family knows.
- Speakers labelled Speaker 1, 2, 3 within a dinner. A tap renames one ("Baba"); names
  stay for the rest of that session.
- Captions flow into the existing conversation, so the v1 history and context rules apply
  to spoken turns too.
- The PWA stays static on GitHub Pages and connects to whichever engine is available.

## Not in this version

- Speech output: text-to-speech, or the owner's own cloned voice.
- Output to glasses. Even Realities G2-style display is a later integration.
- Recognising the same people across dinners (voice enrollment).
- Separating two people who talk over each other.

## Constraints

- **Latency:** about 2 s or less from the end of an utterance to the final translation;
  the draft should appear while the person is still speaking.
- **Secure transport:** the PWA is served over https, so it can only reach the Mac over
  `wss://`. A LAN IP over plain `ws://` is blocked as mixed content. The Mac needs an
  https name: a free tunnel (Tailscale Serve or a Cloudflare quick tunnel) or the same
  Wi-Fi with a trusted certificate.
- **Privacy:** with nunchi-ears or the phone engine, audio goes only to the owner's own
  Mac or stays in the phone. With Soniox, audio goes to Soniox, which Settings says before
  the owner enables it. DeepSeek receives text only, never audio. Nothing is recorded to
  disk.
- **Hardware:** an M3 Mac with 16 GB RAM and about 20 GB of free disk. Phones vary; the
  phone engine must degrade gracefully.
- **Licenses:** Nunchi is Apache-2.0. Server components with other licenses are fine as
  dependencies the owner installs. We do not vendor gated or non-commercial weights.

## Open for the design

1. Which open-source pieces to build on: streaming Whisper, diarization, VAD, language
   ID (research running).
2. The engine protocol: events for partial and final segments, language, speaker, errors.
3. How the owner connects the phone to the Mac (tunnel setup, pairing, token).
4. Which models the phone engine uses, and what it does without speaker labels.
