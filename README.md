# Ulto — Repair Memory

**Take it apart without losing the path back.**

Ulto is an assisted repair-memory and disassembly traceability PWA. It captures structured before/after evidence during a teardown, links removed parts to a physical tray grid (A1–B4), and generates a verified reverse reassembly guide with a print-ready PDF evidence report.

> Ulto is an assisted visual documentation and procedural memory tool. It records observed physical steps and does not certify electrical safety, structural integrity, regulatory compliance, or repair correctness. Disassembly and reassembly are performed solely at the operator's own risk. Always consult the original manufacturer service manuals and adhere to qualified workshop safety procedures.

## Repository layout

```
ulto/
├── .env.example                 backend env template (copy to backend/.env)
├── docker-compose.yml           backend + frontend dev services
├── docs/
│   ├── benchmark_templates/     evaluation rubrics (keyboard, bench clamp)
│   └── sample_session.json      example relational archive document
├── frontend/                    React 19 + TypeScript (strict) + Vite 6 + Tailwind v4 PWA
│   ├── src/
│   │   ├── app/                 App, hash routes, Shell
│   │   ├── capture/             cameraService, frameDiffEngine, captureStateMachine,
│   │   │                        handsFreeTrigger, handSignal, captureSettings
│   │   ├── db/                  db.ts (Dexie), repositories.ts, exportBundle.ts
│   │   ├── features/            capture, debugHud, partsLedger, reassembly, reports,
│   │   │                        sessions, timeline, settings, common
│   │   ├── services/apiClient.ts
│   │   ├── types/               models.ts, schemas.ts (zod)
│   │   └── utils/               blobUtils, mathUtils, voiceRecognition
│   └── tests/                   vitest suites (engine, state machine, storage, flow)
└── backend/                     Python 3.11+ / FastAPI proxy
    ├── app/
    │   ├── config.py            env settings (USE_MOCK_AI, GEMINI_API_KEY, GEMINI_MODEL)
    │   ├── main.py              app, CORS, SlowAPI rate-limit middleware
    │   ├── routers/             analyze.py, video.py
    │   ├── schemas/             analysis.py (Pydantic v2), video.py
    │   └── services/            gemini_service.py, mock_ai_service.py,
    │                            video_keyframe_service.py
    └── tests/                   pytest suites
```

## Quick start

### 1. Backend (FastAPI proxy)

```bash
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
cp ../.env.example .env            # USE_MOCK_AI=true works with no API key
.venv/bin/uvicorn app.main:app --reload --port 8000
```

- `GET /health` → `{status, use_mock_ai, gemini_configured, model}`
- `POST /api/v1/analyze-pair` → multipart `before_image`, `after_image`, `object_label`, `step_number`, `previous_steps_summary`; rate-limited to 20 req/min/IP via SlowAPI; 15 s timeout with 1 retry; strict MIME + 2 MB limit; **no disk writes**; returns `StepAnalysisResponse` plus `X-Ulto-*` diagnostic headers.
- `POST /api/v1/video/extract-steps` → multipart `file` (MP4/WebM), optional `object_label`; samples at 2 FPS with OpenCV headless, zero-mean luminance diff, dHash dedup; returns ordered JPEG keyframe pairs.

For live AI: set `USE_MOCK_AI=false` and `GEMINI_API_KEY=...` in `backend/.env` (or the environment). Keys stay on the backend only.

### 2. Frontend (PWA)

```bash
cd frontend
npm install
npm run dev            # http://localhost:5173, /api proxied to 127.0.0.1:8000
```

`npm run build` produces the production PWA bundle (service worker + manifest via `vite-plugin-pwa`). The PWA is installable and works offline for capture, storage, export and reports. AI suggestions need the backend; without it, candidates stay manual and unconfirmed.

No camera? Use **Demo Mode** in Live Capture (or the camera-error fallback). A synthetic workbench animation feeds the same 160×120 edge engine so the full state machine runs without hardware.

### Docker

```bash
docker compose up
```

### Public static copy (Sites)

A static copy of the built PWA is published at <https://ulto-fjd7kn.freebuff.site> (site id in `site/site.json`, deploy manifest `deploy.json`, worker `site/worker.mjs`). It is installable on a phone over HTTPS and needs no backend for capture, Demo Mode, tray, reassembly, export and PDF reports.

The FastAPI proxy does not run there: `/api/*` and `/health` return `503`, so AI suggestions are unavailable and all steps stay manual. `npm run build` in `frontend/` then a Sites deploy of `deploy.json` updates it.

## How capture works (Phase 1–3)

- `cameraService.ts` requests `{ facingMode: environment, 1280×720, 30 fps }`, checks secure context, and maps `NotAllowedError`, `NotFoundError`, `NotReadableError` to recovery guidance. Demo Mode streams an animated canvas.
- `frameDiffEngine.ts` crops the calibrated ROI, draws it into a **160×120** canvas, computes `Y = 0.299R + 0.587G + 0.114B`, normalizes `Y_norm = clamp(Y − μ + 128, 0, 255)`, and returns `activityScore`, `roiChangeScore`, `lightingShiftScore` (throttled to 10 FPS). `stabilityScore` is the std-dev of the trailing 5 activity samples. No OpenCV in the browser.
- `captureStateMachine.ts`: `IDLE → BASELINE → ACTIVITY → SETTLING → CHANGE_CHECK → CANDIDATE → CONFIRM → BASELINE`.
  - motion (`activityScore > 18` or optional hand landmark inside ROI) → `ACTIVITY` (capture suppressed)
  - stillness for `settlingMs` (1200) → `SETTLING`; 3 stable frames over 300 ms with σ < 4.0 → `CHANGE_CHECK`
  - `lightingShiftScore > 25` → rejected as a lighting event; `roiChangeScore < 12` → transient intrusion; otherwise `CANDIDATE`
  - only explicit operator confirmation (button, Enter, voice “confirm”, Edit-details save) commits the step; discarding keeps the baseline.
- Hands-free: voice keywords “capture” / “mark step”, “confirm”, “reject” / “discard”; HID/Bluetooth keys `Space` (capture), `Enter` (confirm), `AudioVolumeUp` (shutter).
- `DebugHudOverlay` shows FPS, canvas pass time, state, all scores, hand-landmark state, voice state and the last trigger/suppression reason. Thresholds are editable in Settings.

## Local-first data (Phase 2)

Dexie stores: `sessions`, `evidence` (raw binary **Blob** payloads only), `steps`, `parts`, `dependencies`.

- Evidence is never deleted mid-session: merge/reject only flag `orphanedAt`. `deleteSession` purges the session and all blobs.
- Session archive `.zip`: `session.json` (validated with Zod on import; steps, parts, dependencies; no base64) + `images/<assetId>.jpg` raw bytes. Export → delete → import restores everything losslessly.
- `navigator.storage.persist()` is requested on first session creation; the header shows a quota gauge and turns red at ≥ 75 % usage.

## AI contract (Phase 4)

`StepAnalysisResponse` (Pydantic v2, strict): `observed_action`, `visible_changes[]`, `fastener_observation {visible_count|null, confidence: high|low|unknown, note}`, `affected_region_hint`, `uncertainties[]`, `suggested_reassembly`, `reversible_flag`, `review_required`, `model_used`, `is_mock`.

- The backend sends the exact system instruction from the specification, requests JSON with the Pydantic schema, enforces `review_required=true` whenever uncertainties exist, fastener confidence is `unknown`, `visible_count` is null, or `reversible_flag` is false.
- `USE_MOCK_AI=true` returns a deterministic mock (`mock-provider-v1`) for cost-free tests.
- AI text is advisory: candidate steps start as **AI Suggestion — Unconfirmed** (`state: candidate`), and only operator confirmation moves them to `confirmed` / `edited`.

## Parts ledger, reassembly, reports (Phase 5–7)

- **Tray grid** (`A1–B4`, configurable rows/cols): tap a cell to see its parts and origin step; tap a timeline step to light up its cell. Parts can be added when confirming a candidate, in the step editor, or edited/deleted in the cell drawer.
- **Reverse Reassembly**: confirmed steps are inverted. Each screen shows the inverse title, a prominent retrieval callout (“Retrieve: 4x Housing screws from Tray Cell A1”), the original *before* image as the target state, amber hazard banners for `isReversible=false` / warnings / dependencies, and Previous / Flag Issue & Note / Mark Complete controls. The final **Reconciliation** checklist requires every tray cell to be verified empty before the session is marked completed.
- **Report**: on-screen print layout and a `@react-pdf/renderer` PDF (cover stamp with metadata, parts ledger, reassembly verification log, two steps per page with before/after plates, disclaimer footer). Print via browser or download the PDF.
- **Safety**: safety-gate checklist on new sessions (mains disconnected, no damaged Li-ion cells, clear workstation, not in prohibited scope: microwaves, CRTs, mains PSUs, EV/high-voltage packs, compromised cells); persistent red “Halt — Hazardous Condition Encountered” button that stops capture, marks the session not completed, keeps evidence, and shows disposal guidance.

## Tests & checks

```bash
# frontend
cd frontend
npm run typecheck      # tsc --noEmit (strict, noImplicitAny, exactOptionalPropertyTypes)
npm test               # vitest: frame engine, state machine, storage/zip, end-to-end flow
npm run build

# backend
cd backend
.venv/bin/python -m pytest
.venv/bin/python -m mypy --strict app
```

## Phased roadmap status

| Phase | Scope | Status |
|---|---|---|
| 1 | Monorepo, Tailwind v4, camera viewport, Demo Mode, shutter | Implemented |
| 2 | Dexie stores, repositories, persistent storage, zip export/import | Implemented |
| 3 | 160×120 diff engine, state machine, hands-free triggers, debug HUD | Implemented |
| 4 | FastAPI proxy, Gemini multimodal service, mock fallback, rate limit | Implemented |
| 5 | Parts ledger and bi-directional tray grid | Implemented |
| 6 | Mode B video keyframe extraction and reverse reassembly mode | Implemented |
| 7 | PDF report generator, safety lockdown, test suites | Implemented |

Not in scope (by design): payment processors, cloud auth/database, workshop ERP sync, opencv.js in the browser, generic repair chat, autonomous CV screw counting, electrical safety certification.

## Operational notes

- Live camera requires HTTPS or localhost.
- Mode B video processing sends the uploaded file to the backend proxy; it is written to a temporary file only so OpenCV can decode it and is removed in a `finally` block. Still images are never written to disk.
- The optional MediaPipe Hand Landmarker is disabled by default and loads its model from a CDN on demand (max 5 FPS); it is never the primary trigger.
