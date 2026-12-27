# Benchmark Rubric — Unplugged Mechanical USB Keyboard

Low-risk benchmark object #1 (Master Specification Section 11). Use this sheet to score a recorded Ulto session and compute the empirical evaluation metrics.

## Object & preconditions

- Object: unplugged mechanical USB keyboard (no mains power, no battery).
- Tray: default 2 × 4 grid (cells A1–B4).
- Operator: Technician A performs the teardown. Technician B (who did not watch) performs the reassembly later.
- Capture mode: Live Assisted Edge Capture (Demo Mode is not valid for benchmark numbers).

## Ground-truth disassembly steps (annotate before the run)

| # | Expected physical action | Expected parts | Expected tray cell | Non-reversible? |
|---|---|---|---|---|
| 1 | Remove perimeter chassis screws from rear cover | 4–6 screws | A1 | No |
| 2 | Lift rear cover plate off chassis | 1 cover | B1 | No |
| 3 | Detach USB/ribbon connector from PCB | 1 cable/connector | A2 | Yes — latch is brittle |
| 4 | Remove spacebar keycap / stabiliser bar | Keycap + wire | B2 | No |
| 5 | Remove PCB retaining screws | 2–4 screws | A3 | No |

Add rows for the exact device you use. Record the final ground-truth count as `N_ground_truth_steps`.

## Run log

| Field | Value |
|---|---|
| Date / time | |
| Operator | |
| Device model / serial | |
| Firmware / browser | |
| Camera source (live / demo) | |
| Capture mode | |
| `T_ulto_capture` (s) | |
| `T_baseline_manual` (s) — undocumented manual teardown by a second technician on an identical unit | |
| Total candidates generated (`N_total_candidates`) | |
| Candidates confirmed (`N_confirmed_candidates`) | |
| Ground-truth steps captured (`N_captured_true_steps`) | |
| AI suggestions edited or rejected (`N_edited_or_rejected_ai_steps`) | |
| Total AI suggestions (`N_total_ai_suggestions`) | |
| Parts with tray link and reconciled (`N_reconciled_parts_with_tray_link`) | |
| Total removed parts (`N_total_removed_parts`) | |
| Novice reassembly trials / successes | |

## Metrics (Master Specification Section 11)

| Metric | Formula | Target | Result |
|---|---|---|---|
| Step Recall | `N_captured_true_steps / N_ground_truth_steps × 100` | ≥ 85.0 % | |
| Candidate Precision | `N_confirmed_candidates / N_total_candidates_generated × 100` | ≥ 80.0 % | |
| AI Correction Rate | `N_edited_or_rejected_ai_steps / N_total_ai_suggestions × 100` | ≤ 20.0 % | |
| Capture Overhead | `(T_ulto_capture − T_baseline_manual) / T_baseline_manual × 100` | ≤ 15.0 % | |
| Parts Traceability | `N_reconciled_parts_with_tray_link / N_total_removed_parts × 100` | ≥ 95.0 % | |
| Novice Reassembly Success | `N_successful_2nd_person_reassemblies / N_total_reassembly_trials × 100` | ≥ 80.0 % (8/10) | |
| Session Durability | `N_flawless_restored_sessions / N_total_tested_sessions × 100` (tab crash + reload + export → delete → import) | 100.0 % | |

## Qualitative checks

- [ ] Every confirmed step has an immutable before/after image pair.
- [ ] No AI-generated step was auto-accepted; each was confirmed or edited by the operator.
- [ ] Uncertain fastener counts are `null` / `confidence: unknown` (not guessed).
- [ ] Lighting flicker did not create candidate steps (check the Debug HUD logs).
- [ ] Reverse Reassembly Mode showed a parts retrieval callout for every step with parts.
- [ ] The non-reversible ribbon latch step shows an amber hazard banner in reassembly.
- [ ] Final reconciliation required every tray cell to be verified empty.
- [ ] The exported PDF carries the mandatory disclaimer and the Ulto Document Stamp.
- [ ] Export → delete → re-import restored all steps, parts and full-resolution images.

## Notes

Record anomalies (thermal warnings, dropped frames, camera permission failures, backend offline) and whether capture stayed usable.
