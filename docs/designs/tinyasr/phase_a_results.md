# TinyASR Phase A benchmark results

**Date** 2027-01-01 · **Status** Provisional · [Design](design_draft.md) · [Scope](concepts_brief.md) · [Review](consolidated_review_report.md) · [Prior evaluation](../tinyasr_evaluation.md)

This report records the Phase A local comparison between the existing Whisper
(`ears`) pipeline and the standalone TinyASR C API binding (`tinyasr`) on Apple
Silicon macOS. All scores below are **provisional**: independent audio-only
held-out labels (`>= 100` turns and `>= 30` short answers per language) and
bilingual listener `--review` meaning verdicts have not yet been collected.
No private transcripts, recordings, model weights or compiled binaries are stored
in Git.

## Reproducibility pins and verification

| Item | Value |
| --- | --- |
| `nunchi-ears` A1/A2 commit | `6587864` (scorer, `score --review`, `build_tinyasr.sh`, `tinyasr.py`, pins, tests) |
| `nunchi-ears` A3 commit | `0bdfe3d` (`--engine tinyasr`, `first_partial` capture, `soxr` resampling, flat run metadata, README) |
| Upstream TinyASR runtime | `caecfc07cc1ebc5cc13337642ae7641c56455a6d` (C API v10) |
| Models revision (`TelegramMessenger/TinyASR`) | `e536ec4abc61625b162a37275b9bdb6b23c1cc5d` |
| Pinned assets | `silero_vad.onnx`, `tinylid.bin`, `ko.tzf`, `tr-az.tzf`, `en-ru-uk.tzf` |
| Platform | Apple Silicon macOS (`arm64`) |
| Input cadence | Real-time paced 100 ms frames (`mode: "streaming"`), 16 kHz mono 16-bit PCM |

Verification on `nunchi-ears` at `0bdfe3d`:

- `uv run pytest`: 732 passed, 3 deselected.
- `uv run pytest -m slow -v tests/test_tinyasr.py tests/test_bench.py`: 2 passed (real pinned library and KO/TR/EN packs).
- `crapper --changed`: all newly added/edited A3 functions CRAP `<= 8.0` (3 pre-existing A1 functions at `10.0`).
- `dryer --changed`: no duplicate candidates found.
- `mutator --changed`: exit code 0 (0 surviving mutants in A3 `bench_score` targets).

## Synthetic comparison suite (S1–S6)

Generated locally with macOS `say` (`Yuna`, `Yelda`, `Samantha`) and `ffmpeg`
(16 kHz mono 16-bit WAV), run in real time with `--languages ko,tr,en` against
both engines. Timing reports first partial minus labelled onset (`fp p50`) and
final receipt minus labelled end (`fin p50`).

| Scenario | Whisper (`ears`) | TinyASR (`tinyasr`) | Notes |
| --- | --- | --- | --- |
| **S1 — Short answers** (`네, 응, 아니, Evet, Yok, Yes, Okay`) | 6/7 (`네` missed; lang acc 85.7%, MER 12.5%, fin p50 1.01 s, fp unavailable) | 3/7 (`네, 응, 아니, Evet` missed; lang acc 42.9%, MER 62.5%, fp p50 0.58 s, fin p50 0.74 s) | TinyASR dropped more sub-0.5 s replies under `MIN_SPEECH = 0.25 s` and short-clip TinyLID. |
| **S2a — 3-lang alternating** (`맛있어요? → Yes... → 많이 드세요 → Çok teşekkür ederim → 네.`) | 4/5 (`네.` missed; lang acc 80.0%, MER 5.9%, fp p50 1.65 s, fin p50 1.30 s) | 4/5 (`네.` missed; lang acc 80.0%, MER 5.9%, fp p50 0.60 s, fin p50 0.76 s) | Identical accuracy on full turns; TinyASR delivered first partial ~1.05 s earlier and final ~0.54 s earlier. |
| **S2b — Reversed order** | 4/5 (`네.` missed; lang acc 80.0%, MER 5.9%, fp p50 1.41 s, fin p50 1.40 s) | 4/5 (`네.` missed; lang acc 80.0%, MER 5.9%, fp p50 0.58 s, fin p50 0.81 s) | Consistent across both speaker orders. |
| **S3 — Gap sweep (`100 / 300 / 500 ms`)** (`Do you want more tea?` + `네`) | 1 merged line (`D.` / `De. De` / `D.` hallucination) | 1 merged line (`네` dropped) | Neither engine separated replies under the 600 ms silence cut. |
| **S3 — `700 ms` gap** | EN only, `네` missed (fp 1.52 s, fin 0.97 s) | EN only, `네` missed (fp 0.54 s, fin 0.72 s) | Separated cleanly, but the single-syllable synthetic `네` was dropped by both. |
| **S3 — Same-language hesitation (`350 ms`)** (`Yes` + 350 ms + `it was really good.`) | 1 clean final, WER 0.0% (fp 1.78 s, fin 0.68 s) | 1 clean final, WER 0.0% (fp 0.54 s, fin 0.68 s) | Neither engine split a short same-language pause. |
| **S4 — Mixed-language turns** (`오늘 dinner 정말 맛있었어요.`, `Wait a minute, 잠시만요.`) | MER 29.4%, key terms 1/2, 1 false insertion (fp p50 1.48 s, fin p50 0.73 s) | MER 23.5%, key terms 1/2, 0 false insertions (fp p50 0.90 s, fin p50 0.78 s) | Both lost `Wait a minute`; TinyASR omitted `dinner`. |
| **S5 — Names with `--terms`** (`Yebin,Necmi,Nunchi,예빈`) | 5/6 key terms, EN WER 42.9% (KO/TR 0.0%), 0 false insertions (fp p50 1.43 s, fin p50 0.80 s) | 6/6 key terms, EN/KO/TR 0.0% error, 0 false insertions (fp p50 0.56 s, fin p50 0.80 s) | TinyASR `set_context` improved proper-noun recall without false insertions. |
| **S5 — Names without `--terms`** | 5/6 key terms, EN WER 42.9% (KO/TR 0.0%) | 5/6 key terms, EN WER 28.6% (KO/TR 0.0%) | Baseline `ears` ignores terms as a Whisper prompt by design. |
| **S6 — Noise (~12 dB SNR on S2a)** | 4/5 (`네.` missed; MER 5.9%, fp p50 1.46 s, fin p50 1.03 s) | 5/5 (`네.` captured; MER 0.0%, fp p50 0.61 s, fin p50 0.79 s) | Added noise pushed the low-energy `네.` past the VAD onset gate for TinyASR. |
| **S6 — Overlapping speakers (EN + KO)** | 2 lines (diarizer split; MER 21.1%) | 1 merged EN line (KO lost; MER 68.4%) | Without diarization, TinyASR drops the second language during overlap. |

TinyASR cold startup on synthetic runs ranged from `0.319 s` to `0.845 s`.

## Anonymized local recording calibration

Real-time local replay (`--languages ko,en`, no cloud calls, no transcripts or
recording identifiers retained in Git) measured aggregate latency and line
counts on a 120-second excerpt and an 11-clip set (63.9 s total) from one
existing private session. Because the existing short-clip labels lack a
`language` column and independent held-out review, these numbers serve only as
calibration timing evidence.

| Set (`ko,en`, real time) | Engine | Startup | Lines | Language counts | First partial p50 / p95 (n) | Final p50 / p95 (n) |
| --- | --- | ---: | ---: | --- | ---: | ---: |
| 120 s excerpt | `ears` (Whisper) | — | 27 | `ko: 13, en: 14` | 1.46 s / 2.38 s (12) | 0.95 s / 3.17 s (27) |
| 120 s excerpt | `tinyasr` | 0.225 s | 23 | `ko: 13, en: 10` | 0.61 s / 1.38 s (23) | 0.75 s / 0.84 s (23) |
| 11 clips (63.9 s total) | `ears` (Whisper) | — | 20 | `ko: 13, en: 7` | 1.43 s / 2.01 s (10) | 1.11 s / 4.92 s (20) |
| 11 clips (63.9 s total) | `tinyasr` | 0.217 s | 14 | `ko: 9, en: 5` | 0.69 s / 2.43 s (14) | 0.66 s / 0.83 s (14) |

No engine errors or early stops occurred on either set. TinyASR produced a first
partial on every emitted line and cut tail (p95) final latency by 3.8× on the
120 s excerpt (`0.84 s` vs `3.17 s`) and 6.0× on the 11-clip set (`0.83 s` vs
`4.92 s`). It emitted fewer total lines than Whisper on both sets (23 vs 27 and
14 vs 20), consistent with the synthetic short-reply drop risk.

## Status against proposed Phase A thresholds

| Criterion (`design_draft.md`) | Status | Evidence |
| --- | --- | --- |
| Pinned local build, `ctypes` binding, isolated Whisper path, `--engine tinyasr` | Verified | 732 fast tests and 2 real-model smoke tests passed; zero network dependency during replay. |
| Startup and tail latency stability | Verified (lab) | Cold startup `0.217–0.845 s`; real-audio final p95 `0.83–0.84 s` vs Whisper `3.17–4.92 s`. |
| First partial p50 `< 500 ms` | Not met (provisional) | Synthetic `0.48–0.61 s`; real audio `0.61–0.69 s` (faster than Whisper's `1.43–1.46 s`, limited by `MIN_SPEECH = 250 ms` and the initial `0.4 s` TinyLID check). |
| Final transcript p50 `< 700 ms` | Borderline (provisional) | Real 11-clip set `0.66 s`; 120 s excerpt `0.75 s` (`END_AFTER = 600 ms` plus ~60–150 ms decode). |
| Per-language accuracy `> 97%`, short-answer success `> 95%`, wrong-side share `<= Whisper` | Unverified (provisional) | Missing independent audio-only held-out set (`>= 100` turns and `>= 30` short answers per language) and bilingual `--review` verdicts; synthetic S1 favored Whisper (6/7 vs 3/7). |

## Remaining risks and next steps before Phase B

1. **Short-answer recall and TinyLID calibration.** Sub-second answers (`네`, `응`,
   `아니`, `Evet`) were missed more often by TinyASR (3/7 vs 6/7 synthetic) and
   fewer lines were emitted on real audio. `tinylid_detect` returns raw
   probabilities across all 78 languages (not renormalized over the candidate
   subset), so duration-dependent confidence thresholds are still uncalibrated.
2. **Fast cross-language reply merging (100–500 ms).** With a 600 ms silence
   cutoff, both engines merged a short Korean reply into the preceding English
   question.
3. **Overlapping speech and mid-turn code switches.** Without diarization,
   TinyASR dropped the second language in overlapping speech.
4. **Turkish real-audio coverage.** No private Turkish held-out recording was
   available in this run.

**Recommendation:** Hold Phase B (Browser WASM prototype) until a short
calibration and held-out pass is complete:

- Collect consented, independent audio-only `labels.tsv` and bilingual
  `--review` verdicts covering KO, TR and EN (targeting `>= 100` turns and
  `>= 30` short answers per language), then run `bench.py score ... --review`.
- Tune `Segmenter` onset/pause rules and duration-based TinyLID thresholds
  against that calibration split before porting behavior to the browser worker.
