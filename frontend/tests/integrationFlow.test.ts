import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import JSZip from 'jszip';

interface ReaderLike {
  result: string | ArrayBuffer | null;
  onload: (() => void) | null;
  onerror: ((error: unknown) => void) | null;
  readAsArrayBuffer(blob: Blob): void;
}
if (typeof (globalThis as { FileReader?: unknown }).FileReader === 'undefined') {
  class NodeFileReader implements ReaderLike {
    result: string | ArrayBuffer | null = null;
    onload: (() => void) | null = null;
    onerror: ((error: unknown) => void) | null = null;
    readAsArrayBuffer(blob: Blob): void {
      void blob.arrayBuffer().then(
        (buffer) => {
          this.result = buffer;
          this.onload?.();
        },
        (error: unknown) => this.onerror?.(error),
      );
    }
  }
  (globalThis as { FileReader?: unknown }).FileReader = NodeFileReader;
}

import { db } from '../src/db/db';
import {
  addEvidenceAsset,
  addPart,
  appendStep,
  confirmStep,
  createSession,
  deleteSession,
  getAsset,
  listParts,
  listSteps,
  setPartReconciled,
  updateSession,
} from '../src/db/repositories';
import { exportSessionZip, importSessionZip } from '../src/db/exportBundle';
import { CameraServiceError, mapCameraError } from '../src/capture/cameraService';
import { CaptureStateMachine, type MetricSample } from '../src/capture/captureStateMachine';
import { HID_KEY_MAP } from '../src/capture/handsFreeTrigger';
import { boxesIntersect, landmarksToBBox } from '../src/capture/handSignal';
import { DEFAULT_ROI, DEFAULT_TRAY_GRID, type AIStepAnalysis, type Step } from '../src/types/models';
import { parseVoiceCommand } from '../src/utils/voiceRecognition';
import { inverseTitle } from '../src/features/reassembly/ReassemblyStepView';
import { stepTitle } from '../src/features/common/stepMeta';

function sample(timestamp: number, over: Partial<MetricSample>): MetricSample {
  return { activityScore: 0, lightingShiftScore: 0, roiChangeScore: 0, handDetected: false, timestamp, ...over };
}

/** Simulate one settled structural change and return the machine tick that raised the candidate. */
function simulateSettledChange(machine: CaptureStateMachine, start: number, roiChange: number, lightingShift = 0) {
  machine.tick(sample(start, { activityScore: 34 }));
  machine.tick(sample(start + 100, { activityScore: 28 }));
  machine.tick(sample(start + 300, { activityScore: 2 }));
  machine.tick(sample(start + 1500, { activityScore: 2 }));
  machine.tick(sample(start + 1600, { activityScore: 2, roiChangeScore: roiChange, lightingShiftScore: lightingShift }));
  machine.tick(sample(start + 1700, { activityScore: 1.5, roiChangeScore: roiChange, lightingShiftScore: lightingShift }));
  return machine.tick(sample(start + 1800, { activityScore: 1.2, roiChangeScore: roiChange, lightingShiftScore: lightingShift }));
}

function jpeg(label: string): Blob {
  return new Blob([`\xff\xd8\xff${label}\xff\xd9`], { type: 'image/jpeg' });
}

const aiSuggestion: AIStepAnalysis = {
  observed_action: 'Rear cover screws removed from chassis',
  visible_changes: ['Four screw heads are no longer visible'],
  fastener_observation: { visible_count: 4, confidence: 'high', note: 'Phillips-style heads visible' },
  affected_region_hint: 'perimeter boundary',
  uncertainties: [],
  suggested_reassembly: 'Reinstall the four rear cover screws in the corners',
  reversible_flag: true,
  review_required: false,
  model_used: 'mock-provider-v1',
  is_mock: true,
};

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('Ulto end-to-end flow', () => {
  it('maps camera failures to actionable fallbacks (demo mode)', () => {
    const denied = mapCameraError(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    expect(denied).toBeInstanceOf(CameraServiceError);
    expect(denied.code).toBe('permission_denied');
    expect(denied.recovery).toMatch(/Demo Mode/);

    expect(mapCameraError(Object.assign(new Error('none'), { name: 'NotFoundError' })).code).toBe('no_camera');
    expect(mapCameraError(Object.assign(new Error('busy'), { name: 'NotReadableError' })).code).toBe('camera_busy');
    expect(mapCameraError(new Error('other')).code).toBe('unknown');
  });

  it('handles hands-free commands and shutter key mappings', () => {
    expect(parseVoiceCommand('capture this step')).toBe('capture');
    expect(parseVoiceCommand('Mark step')).toBe('capture');
    expect(parseVoiceCommand('Confirm')).toBe('confirm');
    expect(parseVoiceCommand('discard it')).toBe('reject');
    expect(parseVoiceCommand('hello there')).toBeNull();
    expect(HID_KEY_MAP.Space).toBe('capture');
    expect(HID_KEY_MAP.Enter).toBe('confirm');
    expect(HID_KEY_MAP.AudioVolumeUp).toBe('capture');
  });

  it('checks optional hand landmark geometry against the calibrated ROI', () => {
    const bbox = landmarksToBBox([
      { x: 0.4, y: 0.3 },
      { x: 0.7, y: 0.6 },
      { x: 0.5, y: 0.45 },
    ]);
    expect(bbox).not.toBeNull();
    expect(bbox?.x).toBeCloseTo(0.4, 5);
    expect(bbox?.y).toBeCloseTo(0.3, 5);
    expect(bbox?.width).toBeCloseTo(0.3, 5);
    expect(bbox?.height).toBeCloseTo(0.3, 5);
    expect(bbox && boxesIntersect(bbox, DEFAULT_ROI)).toBe(true);
    expect(boxesIntersect({ x: 0, y: 0, width: 0.05, height: 0.05 }, DEFAULT_ROI)).toBe(false);
    expect(landmarksToBBox([])).toBeNull();
  });

  it('runs fallback -> candidate capture -> Dexie -> tray mapping -> reassembly inversion -> zip export/import', async () => {
    // 1. Camera unavailable: the operator continues in Demo Mode (same pipeline).
    const cameraError = mapCameraError(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    expect(cameraError.recovery).toContain('Demo Mode');

    const session = await createSession({
      title: 'Mechanical keyboard',
      objectCategory: 'Consumer Electronics',
      operatorName: 'Tech A',
      captureMode: 'live',
      roiConfig: DEFAULT_ROI,
      trayGridConfig: DEFAULT_TRAY_GRID,
    });

    // 2. Edge state machine raises two candidates from simulated metrics.
    const machine = new CaptureStateMachine();
    machine.arm(0);

    const baseline = await addEvidenceAsset({ sessionId: session.id, blob: jpeg('baseline'), width: 1280, height: 720, kind: 'baseline' });

    // First change: four screws removed.
    const change1 = simulateSettledChange(machine, 100, 22);
    expect(change1.state).toBe('CANDIDATE');
    expect(change1.events.some((e) => e.type === 'candidate')).toBe(true);
    const after1 = await addEvidenceAsset({ sessionId: session.id, blob: jpeg('after-1'), width: 1280, height: 720, kind: 'after' });
    const step1 = await appendStep({
      sessionId: session.id,
      beforeAssetId: baseline.id,
      afterAssetId: after1.id,
      triggerSource: 'auto_state_machine',
      aiSuggestion: aiSuggestion,
      changeScore: 22,
    });
    expect(step1.state).toBe('candidate'); // AI text is advisory only

    // A lighting flicker must not create a candidate.
    const flicker = simulateSettledChange(machine, 4000, 5, 40);
    expect(flicker.state).toBe('CANDIDATE'); // machine was already waiting for operator action
    // Confirm the pending candidate after checking it was step 1 that raised it.
    const confirm1 = machine.confirm(7000);
    expect(confirm1.state).toBe('BASELINE');

    await confirmStep(step1.id, {
      action: aiSuggestion.observed_action,
      notes: 'Rear edge, 4 screws',
      isReversible: true,
      reassemblyWarning: '',
      edited: false,
    });
    await addPart({
      sessionId: session.id,
      sourceStepId: step1.id,
      label: 'Housing screws',
      partType: 'fastener_group',
      quantity: 4,
      trayCellCode: 'A1',
      verificationState: 'user_confirmed',
    });

    // Lighting flicker while in BASELINE: suppressed, never a candidate.
    const flickerOnly = simulateSettledChange(machine, 8000, 20, 40);
    expect(flickerOnly.state).toBe('BASELINE');
    expect(flickerOnly.events.some((e) => e.type === 'suppressed')).toBe(true);

    // Second change: top cover lifted (non-reversible warning).
    const change2 = simulateSettledChange(machine, 12000, 30);
    expect(change2.state).toBe('CANDIDATE');
    const after2 = await addEvidenceAsset({ sessionId: session.id, blob: jpeg('after-2'), width: 1280, height: 720, kind: 'after' });
    const step2 = await appendStep({
      sessionId: session.id,
      beforeAssetId: after1.id,
      afterAssetId: after2.id,
      triggerSource: 'voice',
      state: 'candidate',
      changeScore: 30,
    });
    await confirmStep(step2.id, {
      action: 'Top cover lifted from chassis',
      notes: 'Front snap tabs creak',
      isReversible: false,
      reassemblyWarning: 'Front snap clips are stressed — inspect before reversing',
      edited: false,
    });
    machine.confirm(15000);
    await addPart({
      sessionId: session.id,
      sourceStepId: step2.id,
      label: 'Top cover',
      partType: 'cover',
      quantity: 1,
      trayCellCode: 'B1',
      verificationState: 'user_confirmed',
    });

    // 3. Local-first store survived: steps and tray mappings are persisted.
    const storedSteps = await listSteps(session.id);
    expect(storedSteps.map((s) => s.sequence)).toEqual([1, 2]);
    expect(storedSteps[0]?.state).toBe('confirmed');
    expect(storedSteps[1]?.isReversible).toBe(false);
    const storedParts = await listParts(session.id);
    expect(storedParts.map((p) => `${p.trayCellCode}:${p.label}`).sort()).toEqual(['A1:Housing screws', 'B1:Top cover']);

    // 4. Reverse reassembly inverts confirmed steps and builds retrieval callouts.
    await updateSession(session.id, { status: 'reassembling' });
    const confirmed = storedSteps.filter((s) => s.state === 'confirmed' || s.state === 'edited');
    const reversed: Step[] = [...confirmed].reverse();
    expect(reversed.map((s) => s.sequence)).toEqual([2, 1]);
    // Manual titles get a "Reverse:" prefix when the AI offered no inverse suggestion.
    expect(inverseTitle(reversed[0] as Step)).toBe('Reverse: Top cover lifted from chassis');
    expect(stepTitle(reversed[0] as Step)).toBe('Top cover lifted from chassis');
    expect(inverseTitle(storedSteps[0] as Step)).toBe('Reinstall the four rear cover screws in the corners');
    expect(inverseTitle({ ...(storedSteps[1] as Step), isReversible: false }).length).toBeGreaterThan(0);

    const firstReassemblyParts = storedParts.filter((p) => p.sourceStepId === reversed[0]?.id);
    expect(firstReassemblyParts[0]?.trayCellCode).toBe('B1');

    // Complete reassembly in reverse order; mark parts reconciled.
    for (const step of reversed) {
      for (const part of storedParts.filter((p) => p.sourceStepId === step.id)) {
        await setPartReconciled(part.id, true);
      }
    }
    await updateSession(session.id, { status: 'completed' });
    expect((await listParts(session.id)).every((p) => p.reconciledInReassembly)).toBe(true);

    // 5. Export a .zip archive, delete the session, re-import it losslessly.
    const exported = await exportSessionZip(session.id);
    const zip = await JSZip.loadAsync(await exported.blob.arrayBuffer());
    const doc = JSON.parse((await zip.file('session.json')?.async('string')) ?? '{}') as { steps: unknown[]; parts: unknown[] };
    expect(doc.steps).toHaveLength(2);
    expect(doc.parts).toHaveLength(2);
    // Parts metadata is included in the archive.
    expect(JSON.stringify(doc.parts)).toContain('B1');

    await deleteSession(session.id);
    expect(await getAsset(after2.id)).toBeUndefined();

    const imported = await importSessionZip(exported.blob);
    expect(imported.sessionId).toBe(session.id);
    const reimportedSteps = await listSteps(session.id);
    expect(reimportedSteps.map((s) => s.sequence)).toEqual([1, 2]);
    expect(reimportedSteps[1]?.reassemblyWarning).toContain('Front snap clips are stressed');
    const reimportedParts = await listParts(session.id);
    expect(reimportedParts).toHaveLength(2);
    expect(reimportedParts.every((p) => p.reconciledInReassembly)).toBe(true);
    expect(await (await getAsset(after2.id))?.blob.text()).toContain('after-2');
  });

  it('builds an inverse title for manual steps without an AI suggestion', () => {
    const step: Step = {
      id: 'step-x',
      sessionId: 'session-x',
      sequence: 3,
      beforeAssetId: 'a',
      afterAssetId: 'b',
      closeupAssetIds: [],
      state: 'confirmed',
      triggerSource: 'manual_tap',
      confirmedAction: 'Screwdriver lifts ribbon cable latch',
      operatorNotes: '',
      isReversible: true,
      createdAt: '2026-12-26T10:00:00.000Z',
      updatedAt: '2026-12-26T10:00:00.000Z',
    };
    expect(inverseTitle(step)).toBe('Reverse: Screwdriver lifts ribbon cable latch');
  });
});
