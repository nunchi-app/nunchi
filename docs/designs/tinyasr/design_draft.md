# TinyASR in Nunchi Listen

**Author** Necmi Kural · **Proposed** 2027-01-01 · [Scope](concepts_brief.md) · [Prior evaluation](../tinyasr_evaluation.md)

## Overview

Start with a local comparison on a recording. If the results warrant a phone trial,
offer **Settings → Listening → On this device (TinyASR, experimental)**. The phone
would recognize speech, then send text through the existing translator. The paired
computer remains useful for speaker names, voice memory, recording and the room relay.

## The problem

Today Listen requires a Mac or a separate speech account. Removing that setup is useful
only if both readers can follow the conversation. Nunchi routes by spoken language.
For a Korean guest and an owner who speaks Turkish and English, mistaking “네” for
English can hide the translation from the owner. Confusing Turkish with English hits
the same side but can still change meaning. Measure both errors.

## Goals

1. Compare Whisper and TinyASR on the same privately labelled turns before changing
   Listen. Include noise, missed replies, names, pauses and language switches.
2. Let someone prepare the selected languages once, then start from the microphone
   without audio uploads, a speech account or a second computer.
3. Keep a one-hour conversation usable on a real phone. Report caption, transcript
   and translation delays separately. Keep typed replies available after any failure.

## Non-goals

The prototype will not identify speakers, save audio, translate offline, replace
Whisper, or promise general Windows support. Two phones still require the Ears relay.
Existing speech engines and the user's selected provider keep their current behavior.

## What a successful session looks like

| Starting point | Action | Expected result |
| --- | --- | --- |
| A translation provider is configured | Choose Korean for the guest and Turkish for the owner | See the download size, privacy notice and limits before accepting. Cancel leaves the microphone off. |
| Packs are ready | Tap Listen and say “Çay ister misin?” | The guest sees a Korean translation. The owner sees the Turkish source. No speaker name appears. |
| The guest answers “네” | Speech ends in under a second | A confident Korean result gives the owner one translated reply. An uncertain reply must never silently inherit Turkish. |
| A call interrupts the session | Return and tap Resume | The old draft is gone. A new turn starts without repeating any final. |

The examples describe intended behavior. Neither the phone engine nor the proposed
benchmark option exists yet.
