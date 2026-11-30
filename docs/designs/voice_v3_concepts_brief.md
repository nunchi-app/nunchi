# Listen mode v3 — concepts brief

Status: agreed direction, 2026-11-30. Follows the first real test of listen mode v2 (`voice_design_draft.md`).

## What happened

The owner and Yebin tested listen mode at home for about two minutes (nunchi-ears on the M3 MacBook Air,
phone through the Cloudflare tunnel). Their verdict:

1. Translations are acceptable but not perfect.
2. The owner naturally mixes English and Korean in one sentence; Nunchi mixes those up.
3. It is too slow. When both talk, a line is understood a few seconds after it was said, so a natural
   conversation is hard to follow.

## Evidence

- **Real sentences were dropped.** The server log shows the hallucination guard's rate check dropping
  `Hello Yubin, how are you doing?`, `What kind of talking you want?` and `준비하는 중` as "too fast"
  (VAD spans clip soft onsets). Fixed in nunchi-ears `89cffbd` (0.5 s slack). `감사합니다.` was dropped as
  "short"; not yet explained.
- **Latency, end of speech → translation shown: ~2.2–2.5 s.** Measured on the M3:
  - 0.3 s of silence before the speculative final starts;
  - Whisper large-v3-turbo final: encoder 0.9–1.9 s (always a 30 s window, so short audio costs the same;
    the spread is machine load), decode 0.1–0.3 s;
  - DeepSeek `deepseek-chat`, streamed: first token 0.26–0.38 s, done 0.67–0.93 s for one line.
- **The structural delay is waiting for the sentence to end.** A 4 s sentence is translated ~6.5 s after it
  started. The live captions during speech are in the speaker's language, which does not help the owner.
- **DeepSeek is not the bottleneck.** The owner offered a different architecture if an LLM is too slow; the
  measurements say the LLM is the fastest stage.
- **Mixed speech.** Every utterance gets one language, and the PWA decides the side from that language.
  Korean words in the owner's English make the utterance "Korean", so it is shown as family speech.
  `script_ok` also rejects any Hangul in an English decode.
- **ASR spike (same M3, 2026-11-30)** — Whisper with the encoder cut to the audio length + 1 s, and
  SenseVoice-Small (sherpa-onnx, int8, CPU):

  | clip | Whisper full | Whisper trimmed | SenseVoice |
  |---|---|---|---|
  | Korean 4.8 s | 1.9 s, exact | 0.5 s, exact | 0.3 s, spacing errors |
  | English 4.7 s | 2.1 s, exact | 0.5 s, repeats the last words | 0.3 s, exact |
  | Konglish (Korean voice, English words) | exact (English words in Hangul) | same | 0.2 s, worse |
  | English + Korean + English (two voices) | dropped the English tail | 0.4 s, all three parts | 0.2 s, only `잘.` |
  | Korean, first 2 s | exact | loops for 5.5 s | 0.2 s, exact |

## Decisions (the owner's answers)

1. **Live translation: yes.** Captions in the reader's language should flow while the speaker talks, and
   the final version replaces them. A different architecture is fine if an LLM turns out too slow.
2. **No voice enrollment.** Nunchi must tell who is who from their voices during the conversation, for
   everyone at the table, without mixing up the other people. One enrolled voice would not stop the
   others being confused.
3. **The owner's Korean is shown as said.** When the owner speaks Korean or mixes, the family's half shows
   his Korean as he said it; only the English parts are translated into Korean.

## Goals

- A translated caption appears within ~1.5 s of the words being spoken, while the speaker is still talking.
- The final translation is shown within ~1.2 s of the end of speech (today ~2.3 s).
- No real sentence is dropped by the guards; looping hallucinations still are.
- The owner's mixed sentences reach the family's half, and family speech never lands there untranslated.
- Speakers keep stable, separate labels over a meal.

## Non-goals (v3)

- Voice output and earbuds (later, possibly its own repo: `nunchi-mouth` / `nunchi-sound`).
- The Soniox and phone-only engines (increments 2 and 3 of v2 stay as planned).
- Replacing DeepSeek.

## Open questions for the draft

- Live lane ASR: SenseVoice (fast, CPU, weaker Korean) or trimmed Whisper with loop guards (accurate,
  GPU, needs guards)?
- Owner identification without enrollment: the speaker cluster with mostly owner-language speech already
  exists server-side (`role`); is it reliable enough now that cluster merging is gone?
- What does the owner's half show for the owner's own Korean: the original only, or an English gloss too?
- How is "does not mix up the others" measured before the next dinner?
