# TinyASR for a shared phone

**Author** Necmi Kural · **Date** 2027-01-01 · **Scope** Design proposal

## Overview

A family at dinner should be able to start Listen with one phone and the translation
provider they already use. Today they also need a paired Apple Silicon Mac or a paid
speech service. First test whether a small speech model can reliably route short
Korean, Turkish and English replies to the intended reader.

The [evaluation](../tinyasr_evaluation.md) describes upstream results. No Nunchi
recording or device has been tested with TinyASR yet.

## Analysis

The hardest example is a guest answering “네” immediately after an English question.
Nunchi chooses the reader by language. Guessing English again can hide the answer
from the owner. Waiting for a full second of speech can lose the entire reply.

- Separate recognition from the decision to display a translation. Keep uncertain
  speech briefly on the device. Measure the wait and count unresolved replies as misses.
- A word becoming stable does not end a turn. Keep one owner for each turn, invalidate
  any superseded draft and allow one final. Count translation requests and revisions.
- Download only selected packs. Start with one active decoder and measure reloads
  during language switches. A fast desktop result cannot establish phone endurance.
- Treat local startup failure as terminal. Release the microphone and offer explicit
  recovery. Never send the audio elsewhere to rescue a failed local session.

## Goals and limits

- Compare both engines on the same consented audio, with independent labels, silence
  and real-time playback. Keep recordings, transcripts, labels and run files private.
- Offer an opt-in browser prototype with anonymous captions. Explain download size,
  text sent for translation and how to remove models before the first use.
- Preserve current engines, saved keys, speaker features on Ears and typing.
  Offline translation, new speaker recognition and a replacement room relay are out of scope.

## Alternatives weighed

| Option | Why defer it |
| --- | --- |
| Replace Whisper immediately | English results vary and we have no paired dinner evidence. |
| Always run every candidate decoder | Memory and heat may end a long session. Compare on demand first. |
| Send every early guess to translation | A correction cannot retract text already disclosed or billed. |
| Ship native CPU and hybrid first | Neither removes the computer requirement. Both add packaging work before we know the accuracy. |

## Order of work

1. Extend the existing Ears benchmark at `ffa2a28`. Separate streaming, second pass,
   and real display times. Publish only aggregate findings with permission.
2. Test an anonymous browser engine on real phones. Stop expansion if language
   uncertainty, resource use or wrong-reader errors make conversation unreliable.
3. If justified, reuse the native runtime for Ears on CPU. Compare a separate Apple
   Silicon experiment where only Whisper may finalize speech. Keep today's default.
