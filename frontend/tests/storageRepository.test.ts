import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import JSZip from 'jszip';

// JSZip reads Blob inputs through FileReader. Node has Blob but not FileReader,
// so provide a tiny shim for the archive round-trip test.
interface ReaderLike {
  result: string | ArrayBuffer | null;
  onload: (() => void) | null;
  onerror: ((error: unknown) => void) | null;
  readAsArrayBuffer(blob: Blob): void;
  readAsDataURL(blob: Blob): void;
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
    readAsDataURL(blob: Blob): void {
      void blob.arrayBuffer().then(
        (buffer) => {
          const base64 = Buffer.from(buffer).toString('base64');
          this.result = `data:${blob.type || 'application/octet-stream'};base64,${base64}`;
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
  addDependency,
  addEvidenceAsset,
  addPart,
  appendStep,
  attachAiSuggestion,
  confirmStep,
  deleteSession,
  getAsset,
  getSession,
  listDependencies,
  listParts,
  listSteps,
  mergeStepWithPrevious,
  rejectStep,
  updateSession,
} from '../src/db/repositories';
import { exportSessionZip, importSessionZip } from '../src/db/exportBundle';
import { DEFAULT_ROI, DEFAULT_TRAY_GRID, type AIStepAnalysis, type Session } from '../src/types/models';

function jpegBlob(payload: string): Blob {
  return new Blob([`\xff\xd8\xff${payload}\xff\xd9`], { type: 'image/jpeg' });
}

const mockAi: AIStepAnalysis = {
  observed_action: 'Four chassis screws removed from rear cover',
  visible_changes: ['Screws absent from corners'],
  fastener_observation: { visible_count: 4, confidence: 'high', note: 'Phillips heads visible' },
  affected_region_hint: 'perimeter',
  uncertainties: [],
  suggested_reassembly: 'Refit 4 chassis screws (Step 1 Reverse)',
  reversible_flag: true,
  review_required: false,
  model_used: 'mock-provider-v1',
  is_mock: true,
};

async function createTestSession(): Promise<Session> {
  const { createSession } = await import('../src/db/repositories');
  return createSession({
    title: 'Mechanical keyboard teardown',
    objectCategory: 'Consumer Electronics',
    deviceModel: 'KB-87',
    operatorName: 'Tech A',
    captureMode: 'live',
    roiConfig: DEFAULT_ROI,
    trayGridConfig: DEFAULT_TRAY_GRID,
  });
}

async function addPair(sessionId: string, before: Blob, after: Blob) {
  const beforeAsset = await addEvidenceAsset({ sessionId, blob: before, width: 1280, height: 720, kind: 'before' });
  const afterAsset = await addEvidenceAsset({ sessionId, blob: after, width: 1280, height: 720, kind: 'after' });
  return { beforeAsset, afterAsset };
}

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('local-first storage repositories', () => {
  it('creates a session with a safety timestamp and the default tray config', async () => {
    const session = await createTestSession();
    expect(session.id).toBeTruthy();
    expect(session.status).toBe('capturing');
    expect(session.trayGridConfig).toEqual({ rows: 2, cols: 4 });
    expect(Number.isNaN(Date.parse(session.safetyConfirmedAt))).toBe(false);
    const loaded = await getSession(session.id);
    expect(loaded?.title).toBe('Mechanical keyboard teardown');
    expect(session.deviceModel).toBe('KB-87');
  });

  it('stores evidence as binary Blobs and keeps AI suggestions unconfirmed', async () => {
    const session = await createTestSession();
    const { beforeAsset, afterAsset } = await addPair(session.id, jpegBlob('before-1'), jpegBlob('after-1'));

    const stored = await getAsset(beforeAsset.id);
    expect(stored?.blob).toBeInstanceOf(Blob);
    expect(stored?.byteSize).toBeGreaterThan(0);

    const step = await appendStep({
      sessionId: session.id,
      beforeAssetId: beforeAsset.id,
      afterAssetId: afterAsset.id,
      triggerSource: 'auto_state_machine',
      aiSuggestion: mockAi,
    });
    // An AI suggestion never auto-confirms a step.
    expect(step.state).toBe('candidate');
    expect(step.confirmedAction).toBe('');
    expect(step.aiSuggestion?.observed_action).toBe(mockAi.observed_action);
    expect(step.sequence).toBe(1);
  });

  it('confirms steps explicitly and assigns sequences in order', async () => {
    const session = await createTestSession();
    const pair1 = await addPair(session.id, jpegBlob('b1'), jpegBlob('a1'));
    const step1 = await appendStep({
      sessionId: session.id,
      beforeAssetId: pair1.beforeAsset.id,
      afterAssetId: pair1.afterAsset.id,
      triggerSource: 'auto_state_machine',
      aiSuggestion: mockAi,
    });
    await confirmStep(step1.id, {
      action: 'Edited title: rear cover screws removed',
      notes: 'Slightly stiff threads',
      isReversible: true,
      reassemblyWarning: '',
      edited: true,
    });
    const pair2 = await addPair(session.id, pair1.afterAsset.blob, jpegBlob('a2'));
    await appendStep({
      sessionId: session.id,
      beforeAssetId: pair2.beforeAsset.id,
      afterAssetId: pair2.afterAsset.id,
      triggerSource: 'manual_tap',
    });

    const steps = await listSteps(session.id);
    expect(steps.map((s) => s.sequence)).toEqual([1, 2]);
    expect(steps[0]?.state).toBe('edited');
    expect(steps[0]?.confirmedAction).toBe('Edited title: rear cover screws removed');
    expect(steps[1]?.state).toBe('confirmed');
  });

  it('maps parts to tray cells and allows cross-reference lookup by step', async () => {
    const session = await createTestSession();
    const pair = await addPair(session.id, jpegBlob('b'), jpegBlob('a'));
    const step = await appendStep({
      sessionId: session.id,
      beforeAssetId: pair.beforeAsset.id,
      afterAssetId: pair.afterAsset.id,
      triggerSource: 'manual_tap',
      confirmedAction: 'Cover lifted',
    });
    const screws = await addPart({
      sessionId: session.id,
      sourceStepId: step.id,
      label: 'Housing screws',
      partType: 'fastener_group',
      quantity: 4,
      trayCellCode: 'A1',
    });
    await addPart({
      sessionId: session.id,
      sourceStepId: step.id,
      label: 'Top cover',
      partType: 'cover',
      quantity: 1,
      trayCellCode: 'B2',
    });

    const parts = await listParts(session.id);
    expect(parts).toHaveLength(2);
    expect(parts.find((p) => p.id === screws.id)?.trayCellCode).toBe('A1');
    expect(parts.find((p) => p.trayCellCode === 'B2')?.sourceStepId).toBe(step.id);
    expect(parts.every((p) => p.reconciledInReassembly === false)).toBe(true);
  });

  it('merges a step into the previous step and flags orphaned evidence without deleting it', async () => {
    const session = await createTestSession();
    const base = await addEvidenceAsset({ sessionId: session.id, blob: jpegBlob('baseline'), width: 10, height: 10, kind: 'baseline' });
    const pair1 = await addPair(session.id, base.blob, jpegBlob('after-1'));
    const step1 = await appendStep({
      sessionId: session.id,
      beforeAssetId: base.id,
      afterAssetId: pair1.afterAsset.id,
      triggerSource: 'auto_state_machine',
      confirmedAction: 'Screws removed',
    });
    await addPart({ sessionId: session.id, sourceStepId: step1.id, label: 'Screws', partType: 'fastener_group', quantity: 4, trayCellCode: 'A1' });

    const pair2 = await addPair(session.id, pair1.afterAsset.blob, jpegBlob('after-2'));
    const step2 = await appendStep({
      sessionId: session.id,
      beforeAssetId: pair2.beforeAsset.id,
      afterAssetId: pair2.afterAsset.id,
      triggerSource: 'manual_tap',
      confirmedAction: 'Cover lifted',
    });
    await addPart({ sessionId: session.id, sourceStepId: step2.id, label: 'Cover', partType: 'cover', quantity: 1, trayCellCode: 'A2' });

    const merged = await mergeStepWithPrevious(session.id, step2.id);
    expect(merged?.id).toBe(step1.id);
    expect(merged?.afterAssetId).toBe(pair2.afterAsset.id);
    expect(merged?.sequence).toBe(1);

    // The merged step is hidden from the live timeline but kept in the store.
    const live = await listSteps(session.id);
    expect(live).toHaveLength(1);
    const all = await listSteps(session.id, true);
    expect(all).toHaveLength(2);
    expect(all.find((s) => s.id === step2.id)?.state).toBe('merged');

    // Parts moved to the surviving step.
    const parts = await listParts(session.id);
    expect(parts).toHaveLength(2);
    expect(parts.every((p) => p.sourceStepId === step1.id)).toBe(true);

    // Evidence is never hard-deleted: the unreferenced before-asset is only flagged.
    const orphan = await getAsset(pair2.beforeAsset.id);
    expect(orphan).toBeDefined();
    expect(orphan?.orphanedAt).toBeTruthy();
    const evidenceCount = await db.evidence.where('sessionId').equals(session.id).count();
    expect(evidenceCount).toBe(5); // base + 2 + 2
  });

  it('rejects a step without hard-deleting its evidence', async () => {
    const session = await createTestSession();
    const pair = await addPair(session.id, jpegBlob('b'), jpegBlob('a'));
    const step = await appendStep({
      sessionId: session.id,
      beforeAssetId: pair.beforeAsset.id,
      afterAssetId: pair.afterAsset.id,
      triggerSource: 'auto_state_machine',
      state: 'candidate',
    });
    await rejectStep(step.id);
    expect(await listSteps(session.id)).toHaveLength(0);
    expect(await getAsset(pair.afterAsset.id)).toBeDefined();
    expect(await listSteps(session.id, true)).toHaveLength(1);
  });

  it('purges the session and every linked blob on deleteSession', async () => {
    const session = await createTestSession();
    const pair = await addPair(session.id, jpegBlob('b'), jpegBlob('a'));
    const step = await appendStep({
      sessionId: session.id,
      beforeAssetId: pair.beforeAsset.id,
      afterAssetId: pair.afterAsset.id,
      triggerSource: 'manual_tap',
    });
    await addPart({ sessionId: session.id, sourceStepId: step.id, label: 'Screws', partType: 'fastener_group', quantity: 2, trayCellCode: 'A1' });
    await addDependency({ sessionId: session.id, fromStepId: step.id, toStepId: step.id, dependencyType: 'alignment_critical', note: 'Align cover seam' });

    await deleteSession(session.id);
    expect(await getSession(session.id)).toBeUndefined();
    expect(await db.evidence.where('sessionId').equals(session.id).count()).toBe(0);
    expect(await db.steps.where('sessionId').equals(session.id).count()).toBe(0);
    expect(await db.parts.where('sessionId').equals(session.id).count()).toBe(0);
    expect(await listDependencies(session.id)).toHaveLength(0);
  });

  it('persists AI suggestions attached after the step was stored', async () => {
    const session = await createTestSession();
    const pair = await addPair(session.id, jpegBlob('b'), jpegBlob('a'));
    const step = await appendStep({
      sessionId: session.id,
      beforeAssetId: pair.beforeAsset.id,
      afterAssetId: pair.afterAsset.id,
      triggerSource: 'auto_state_machine',
      state: 'candidate',
    });
    await attachAiSuggestion(step.id, mockAi);
    await updateSession(session.id, { status: 'reviewing' });
    const steps = await listSteps(session.id);
    expect(steps[0]?.aiSuggestion?.model_used).toBe('mock-provider-v1');
    expect(steps[0]?.state).toBe('candidate');
    expect((await getSession(session.id))?.status).toBe('reviewing');
  });
});

describe('session archive (.zip) export / import', () => {
  async function buildPopulatedSession() {
    const session = await createTestSession();
    const base = await addEvidenceAsset({ sessionId: session.id, blob: jpegBlob('baseline-raw-bytes'), width: 1280, height: 720, kind: 'baseline' });
    const after1 = await addEvidenceAsset({ sessionId: session.id, blob: jpegBlob('after-1-raw-bytes'), width: 1280, height: 720, kind: 'after' });
    const step1 = await appendStep({
      sessionId: session.id,
      beforeAssetId: base.id,
      afterAssetId: after1.id,
      triggerSource: 'auto_state_machine',
      aiSuggestion: mockAi,
      changeScore: 33.5,
    });
    await confirmStep(step1.id, {
      action: 'Four chassis screws removed',
      notes: 'Rear edge',
      isReversible: true,
      reassemblyWarning: '',
      edited: false,
    });
    const closeup = await addEvidenceAsset({ sessionId: session.id, blob: jpegBlob('macro-raw-bytes'), width: 640, height: 480, kind: 'closeup' });
    const { addCloseupAsset } = await import('../src/db/repositories');
    await addCloseupAsset(step1.id, closeup);
    await addPart({ sessionId: session.id, sourceStepId: step1.id, label: 'Housing screws', partType: 'fastener_group', quantity: 4, trayCellCode: 'A1' });

    const after2 = await addEvidenceAsset({ sessionId: session.id, blob: jpegBlob('after-2-raw-bytes'), width: 1280, height: 720, kind: 'after' });
    const step2 = await appendStep({
      sessionId: session.id,
      beforeAssetId: after1.id,
      afterAssetId: after2.id,
      triggerSource: 'manual_tap',
      confirmedAction: 'Top cover lifted',
      operatorNotes: 'Snap tabs at the front edge',
      isReversible: false,
      reassemblyWarning: 'Front snap clips are stressed',
    });
    await addPart({ sessionId: session.id, sourceStepId: step2.id, label: 'Top cover', partType: 'cover', quantity: 1, trayCellCode: 'B1' });
    await addDependency({ sessionId: session.id, fromStepId: step1.id, toStepId: step2.id, dependencyType: 'alignment_critical', note: 'Align snap tabs before pressing' });
    return { session, step1, step2 };
  }

  it('writes session.json and raw images/, then restores everything losslessly after delete', async () => {
    const { session, step1, step2 } = await buildPopulatedSession();

    const exported = await exportSessionZip(session.id);
    expect(exported.filename.endsWith('.zip')).toBe(true);

    // Inspect archive layout.
    const zip = await JSZip.loadAsync(await exported.blob.arrayBuffer());
    const sessionJson = await zip.file('session.json')?.async('string');
    expect(sessionJson).toBeTruthy();
    const doc = JSON.parse(sessionJson ?? '{}') as { schemaVersion: number; steps: unknown[]; parts: unknown[]; dependencies: unknown[]; session: { id: string } };
    expect(doc.schemaVersion).toBe(1);
    expect(doc.session.id).toBe(session.id);
    expect(doc.steps).toHaveLength(2);
    expect(doc.parts).toHaveLength(2);
    expect(doc.dependencies).toHaveLength(1);
    // Blob payloads are never embedded as base64 inside session.json.
    expect(sessionJson).not.toContain('data:image');
    expect(sessionJson).not.toContain('base64');

    const imageEntries = Object.keys(zip.files).filter((name) => name.startsWith('images/') && !zip.files[name]?.dir);
    expect(imageEntries).toHaveLength(4); // baseline, after-1 (also step 2 before), close-up, after-2
    expect(imageEntries.every((name) => name.endsWith('.jpg'))).toBe(true);

    // Delete the session locally, then re-import the archive offline.
    await deleteSession(session.id);
    expect(await getSession(session.id)).toBeUndefined();
    expect(await db.evidence.count()).toBe(0);

    const imported = await importSessionZip(exported.blob);
    expect(imported.sessionId).toBe(session.id);
    expect(imported.stepCount).toBe(2);
    expect(imported.assetCount).toBe(4);

    const restoredSteps = await listSteps(session.id);
    expect(restoredSteps).toHaveLength(2);
    expect(restoredSteps[0]).toMatchObject({
      id: step1.id,
      state: 'confirmed',
      confirmedAction: 'Four chassis screws removed',
      isReversible: true,
      sequence: 1,
    });
    expect(restoredSteps[0]?.aiSuggestion?.observed_action).toBe(mockAi.observed_action);
    expect(restoredSteps[0]?.closeupAssetIds).toHaveLength(1);
    expect(restoredSteps[1]).toMatchObject({
      id: step2.id,
      state: 'confirmed',
      confirmedAction: 'Top cover lifted',
      operatorNotes: 'Snap tabs at the front edge',
      isReversible: false,
      reassemblyWarning: 'Front snap clips are stressed',
    });

    const restoredParts = await listParts(session.id);
    expect(restoredParts).toHaveLength(2);
    expect(restoredParts.find((p) => p.trayCellCode === 'A1')).toMatchObject({ label: 'Housing screws', quantity: 4, sourceStepId: step1.id });
    expect((await listDependencies(session.id))[0]).toMatchObject({ dependencyType: 'alignment_critical' });

    // Binary payloads are byte-identical.
    const restoredAsset = await getAsset(restoredSteps[0]?.afterAssetId ?? '');
    expect(restoredAsset?.blob).toBeInstanceOf(Blob);
    expect(await restoredAsset?.blob.text()).toBe('\xff\xd8\xffafter-1-raw-bytes\xff\xd9');
    expect(restoredAsset?.mimeType).toBe('image/jpeg');
    const restoredSession = await getSession(session.id);
    expect(restoredSession?.title).toBe('Mechanical keyboard teardown');
    expect(restoredSession?.trayGridConfig).toEqual({ rows: 2, cols: 4 });
  });

  it('rejects an archive that is not a zip or has a bad schema', async () => {
    await expect(importSessionZip(new Blob(['not a zip']))).rejects.toThrow(/valid \.zip/);

    const zip = new JSZip();
    zip.file('session.json', JSON.stringify({ schemaVersion: 1, app: 'ulto' }));
    const badBlob = await zip.generateAsync({ type: 'blob' });
    await expect(importSessionZip(badBlob)).rejects.toThrow(/Invalid session archive/);
  });

  it('rejects an archive that references missing images', async () => {
    const { session } = await buildPopulatedSession();
    const exported = await exportSessionZip(session.id);
    const zip = await JSZip.loadAsync(await exported.blob.arrayBuffer());
    const afterFiles = Object.keys(zip.files).filter((name) => name.startsWith('images/') && !zip.files[name]?.dir);
    for (const name of afterFiles) zip.remove(name);
    const broken = await zip.generateAsync({ type: 'blob' });
    await expect(importSessionZip(broken)).rejects.toThrow(/missing \d+ evidence image/);
  });
});
