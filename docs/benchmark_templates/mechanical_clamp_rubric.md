# Benchmark Rubric — Small Mechanical Bench Clamp / Vise

Low-risk benchmark object #5 (Master Specification Section 11). The threaded lead screw, retaining pins and guide rods make this a good test of fastener grouping and alignment-critical notes.

## Object & preconditions

- Object: small mechanical bench clamp or vise, fully closed and unloaded. No springs under tension that can release unexpectedly.
- Tray: default 2 × 4 grid (cells A1–B4).
- Operator: Technician A (teardown). Technician B, who did not watch the teardown, performs the reassembly.
- Capture mode: Live Assisted Edge Capture.

## Ground-truth disassembly steps (annotate before the run)

| # | Expected physical action | Expected parts | Expected tray cell | Non-reversible? |
|---|---|---|---|---|
| 1 | Drive jaw plate retaining screws out | 2–4 screws | A1 | No |
| 2 | Remove fixed jaw plate | 1 jaw plate | B1 | No |
| 3 | Extract threaded lead screw retaining pin (drive out with punch) | 1 pin | A2 | Yes — friction fit, check pin deformation |
| 4 | Wind lead screw out of the body thread | 1 lead screw + handle bar | B2 | No |
| 5 | Slide moving jaw and guide rod out | 1 rod, 1 jaw | A3 | Alignment-critical — mark rod orientation |

Record the final ground-truth count as `N_ground_truth_steps`.

## Run log

| Field | Value |
|---|---|
| Date / time | |
| Operator | |
| Clamp model / serial | |
| Firmware / browser | |
| Camera source (live / demo) | |
| `T_ulto_capture` (s) | |
| `T_baseline_manual` (s) | |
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
| Session Durability | `N_flawless_restored_sessions / N_total_tested_sessions × 100` | 100.0 % | |

## Clamp-specific checks

- [ ] The lead screw retaining pin step is flagged non-reversible or carries a reassembly warning.
- [ ] The guide rod step notes orientation / alignment (dependency `alignment_critical` or an operator note).
- [ ] During reassembly the retrieval banner names the exact cell for the pin and the guide rod.
- [ ] The final reconciliation confirms every cell (A1–B4) is empty; no pin or screw is left in the tray.
- [ ] The PDF parts ledger lists every fastener group with its tray cell and origin step.
- [ ] AI output never states torque values, thread pitch or internal dimensions.

## Notes

Record anomalies (lighting changes, camera motion, re-calibration, merges) and whether the candidate was correctly suppressed or accepted.
