# TinyASR design review

Five stages reviewed [the design](design_draft.md) at `5f3900c` on 2027-01-01.
The review covered three readable text files including the [brief](concepts_brief.md)
and [evaluation](../tinyasr_evaluation.md). No attachments or recordings were used.
All ten reviewer assignments returned findings. The comprehension reviewer saw
only the draft. The intermediate review also read the first three reports.

## Intent check

**What this proposes**

Compare TinyASR with Whisper on privately labelled recordings. If results justify a trial, let phones recognize speech locally and ask the owner to resolve uncertain languages.

**How the existing system works, per this document**

Listen requires a Mac or a speech account. Nunchi uses the detected language to decide who sees the translation.

## Findings and disposition

All findings concern `design_draft.md`. The counts below group duplicate findings
from the initial reviewers. Changes describe requirements for future implementation.
The microphone issue remains open in the running app.

| File | Blocker | Major | Nit |
| --- | ---: | ---: | ---: |
| design_draft.md | 1 | 8 | 1 |

| Stage and lens | Severity | Original section and lines | Action added to the plan |
| --- | --- | --- | --- |
| 9 · Codebase | Blocker | B.3, 265–270 | Cover failures in AudioContext creation and wiring after permission. Test track cleanup before shipping. |
| 5 · Strategy and inventive review | Major | One turn, 110–128 | Test immediate replies at 100–700 ms gaps and same-language hesitations. Hold trials if replies merge. |
| 5 · Strategy | Major | A, 215–223 | Restrict Whisper-seeded labels to calibration. Label held-out recordings independently. |
| 6 · Comprehension | Major | A, 236–247 | Apply thresholds per language, counting misses. |
| 7 · Design | Major | One turn, 129–146 | Enforce the replay deadline outside a blocked worker. Reject late results and terminate stalled work. |
| 7 · Style | Major | One turn, 120–123 | Treat mid-sentence switches as an open measurement. |
| 8 · Strategy | Major | C, 293–310 | Repeat the same held-out test through the built worker on each target. |
| 9 · Readiness | Major | A, 191–247 | Record human meaning judgments and ambiguous matches against frozen labels and runs. |
| 9 · Style | Major | D, 329–331 | Set proposed hybrid limits for latency, visible edits and translation volume before comparing runs. |
| 7 · Structure | Nit | Privacy and recovery, 179–182 | Give release checks their own heading. |

## Decision

Start with the local benchmark and synthetic fixtures. No deployment decision
follows from this review. A passing CI run checks the existing app. It cannot
establish TinyASR accuracy, device endurance or microphone cleanup in future code.
