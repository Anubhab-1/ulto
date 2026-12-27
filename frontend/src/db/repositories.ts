/**
 * Transactional repository functions for Ulto's local-first IndexedDB store.
 *
 * Invariants:
 *  - Evidence rows are never hard-deleted while a session is active (merge /
 *    reject only flag `orphanedAt`). Only deleteSession purges blobs.
 *  - Every mutation bumps the session `updatedAt` timestamp.
 */
import type { UpdateSpec } from 'dexie';
import { db } from './db';
import type {
  ActionDependency,
  AIStepAnalysis,
  AssetKind,
  EvidenceAsset,
  NormalizedROI,
  PartRecord,
  PartType,
  Session,
  SessionArchive,
  SessionStatus,
  Step,
  StepState,
  TrayGridConfig,
  TriggerSource,
  UUID,
  VerificationState,
} from '../types/models';
import { uuid } from '../utils/mathUtils';

export interface NewSessionInput {
  title: string;
  objectCategory: string;
  deviceModel?: string;
  operatorName?: string;
  captureMode: Session['captureMode'];
  roiConfig: NormalizedROI;
  trayGridConfig: TrayGridConfig;
}

export interface StorageEstimate {
  usage: number;
  quota: number;
  percent: number;
}

export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage || !navigator.storage.persist) return false;
  try {
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export async function getStorageEstimate(): Promise<StorageEstimate> {
  if (typeof navigator === 'undefined' || !navigator.storage || !navigator.storage.estimate) {
    return { usage: 0, quota: 0, percent: 0 };
  }
  try {
    const estimate = await navigator.storage.estimate();
    const usage = estimate.usage ?? 0;
    const quota = estimate.quota ?? 0;
    const percent = quota > 0 ? (usage / quota) * 100 : 0;
    return { usage, quota, percent };
  } catch {
    return { usage: 0, quota: 0, percent: 0 };
  }
}

function nowIso(): string {
  return new Date().toISOString();
}

async function touchSession(sessionId: UUID): Promise<void> {
  await db.sessions.update(sessionId, { updatedAt: nowIso() });
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

export async function createSession(input: NewSessionInput): Promise<Session> {
  // Activate persistent storage when the operator starts their first session.
  const count = await db.sessions.count();
  if (count === 0) await requestPersistentStorage();

  const timestamp = nowIso();
  const session: Session = {
    id: uuid(),
    title: input.title.trim(),
    objectCategory: input.objectCategory,
    captureMode: input.captureMode,
    status: input.captureMode === 'live' ? 'capturing' : 'reviewing',
    safetyConfirmedAt: timestamp,
    roiConfig: input.roiConfig,
    trayGridConfig: input.trayGridConfig,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  if (input.deviceModel && input.deviceModel.trim()) session.deviceModel = input.deviceModel.trim();
  if (input.operatorName && input.operatorName.trim()) session.operatorName = input.operatorName.trim();

  await db.sessions.add(session);
  return session;
}

export async function getSession(id: UUID): Promise<Session | undefined> {
  return db.sessions.get(id);
}

export async function listSessions(): Promise<Session[]> {
  const all = await db.sessions.toArray();
  return all.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export interface SessionSummary {
  session: Session;
  stepCount: number;
  confirmedStepCount: number;
  partCount: number;
}

export async function listSessionSummaries(): Promise<SessionSummary[]> {
  const sessions = await listSessions();
  const summaries: SessionSummary[] = [];
  for (const session of sessions) {
    const steps = await db.steps.where('sessionId').equals(session.id).toArray();
    const parts = await db.parts.where('sessionId').equals(session.id).toArray();
    summaries.push({
      session,
      stepCount: steps.filter((s) => s.state !== 'rejected' && s.state !== 'merged').length,
      confirmedStepCount: steps.filter((s) => s.state === 'confirmed' || s.state === 'edited').length,
      partCount: parts.length,
    });
  }
  return summaries;
}

export interface SessionPatch {
  title?: string;
  objectCategory?: string;
  deviceModel?: string;
  operatorName?: string;
  status?: SessionStatus;
  roiConfig?: NormalizedROI;
  trayGridConfig?: TrayGridConfig;
}

export async function updateSession(id: UUID, patch: SessionPatch): Promise<void> {
  await db.sessions.update(id, { ...patch, updatedAt: nowIso() });
}

/** Immediate purge: deletes the session and every linked binary blob. */
export async function deleteSession(id: UUID): Promise<void> {
  await db.transaction('rw', [db.sessions, db.evidence, db.steps, db.parts, db.dependencies], async () => {
    await db.evidence.where('sessionId').equals(id).delete();
    await db.steps.where('sessionId').equals(id).delete();
    await db.parts.where('sessionId').equals(id).delete();
    await db.dependencies.where('sessionId').equals(id).delete();
    await db.sessions.delete(id);
  });
}

// ---------------------------------------------------------------------------
// Evidence assets (raw binary Blobs only)
// ---------------------------------------------------------------------------

export interface NewAssetInput {
  sessionId: UUID;
  blob: Blob;
  width: number;
  height: number;
  kind: AssetKind;
  mimeType?: EvidenceAsset['mimeType'];
}

export async function addEvidenceAsset(input: NewAssetInput): Promise<EvidenceAsset> {
  const asset: EvidenceAsset = {
    id: uuid(),
    sessionId: input.sessionId,
    mimeType: input.mimeType ?? 'image/jpeg',
    blob: input.blob,
    width: input.width,
    height: input.height,
    byteSize: input.blob.size,
    kind: input.kind,
    createdAt: nowIso(),
  };
  await db.evidence.add(asset);
  await touchSession(input.sessionId);
  return asset;
}

export async function getAsset(id: UUID): Promise<EvidenceAsset | undefined> {
  return db.evidence.get(id);
}

export async function getAssetsByIds(ids: readonly UUID[]): Promise<Map<UUID, EvidenceAsset>> {
  const unique = Array.from(new Set(ids));
  const rows = await db.evidence.bulkGet(unique);
  const map = new Map<UUID, EvidenceAsset>();
  rows.forEach((row) => {
    if (row) map.set(row.id, row);
  });
  return map;
}

export async function listSessionAssets(sessionId: UUID): Promise<EvidenceAsset[]> {
  return db.evidence.where('sessionId').equals(sessionId).toArray();
}

/** Flag an asset as orphaned if no live step references it. Never hard-deletes. */
async function flagOrphans(sessionId: UUID): Promise<void> {
  const steps = await db.steps.where('sessionId').equals(sessionId).toArray();
  const live = steps.filter((s) => s.state !== 'merged' && s.state !== 'rejected');
  const referenced = new Set<UUID>();
  for (const step of live) {
    referenced.add(step.beforeAssetId);
    referenced.add(step.afterAssetId);
    for (const closeup of step.closeupAssetIds) referenced.add(closeup);
  }
  const assets = await db.evidence.where('sessionId').equals(sessionId).toArray();
  const timestamp = nowIso();
  for (const asset of assets) {
    if (!referenced.has(asset.id) && !asset.orphanedAt) {
      await db.evidence.update(asset.id, { orphanedAt: timestamp });
    }
  }
}

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

export interface NewStepInput {
  sessionId: UUID;
  beforeAssetId: UUID;
  afterAssetId: UUID;
  triggerSource: TriggerSource;
  confirmedAction?: string;
  operatorNotes?: string;
  isReversible?: boolean;
  reassemblyWarning?: string;
  changeScore?: number;
  closeupAssetIds?: UUID[];
  aiSuggestion?: AIStepAnalysis;
  state?: StepState;
}

/**
 * Append a step. AI-generated descriptions are advisory: a step created with
 * an aiSuggestion starts as state 'candidate' unless a state is given.
 */
export async function appendStep(input: NewStepInput): Promise<Step> {
  const timestamp = nowIso();
  const created = await db.transaction('rw', [db.steps, db.sessions], async () => {
    const existing = await db.steps.where('sessionId').equals(input.sessionId).toArray();
    const maxSequence = existing.reduce((max, s) => (s.sequence > max ? s.sequence : max), 0);
    const step: Step = {
      id: uuid(),
      sessionId: input.sessionId,
      sequence: maxSequence + 1,
      beforeAssetId: input.beforeAssetId,
      afterAssetId: input.afterAssetId,
      closeupAssetIds: input.closeupAssetIds ? [...input.closeupAssetIds] : [],
      state: input.state ?? (input.aiSuggestion ? 'candidate' : 'confirmed'),
      triggerSource: input.triggerSource,
      confirmedAction: input.confirmedAction ?? '',
      operatorNotes: input.operatorNotes ?? '',
      isReversible: input.isReversible ?? (input.aiSuggestion ? input.aiSuggestion.reversible_flag : true),
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    if (input.aiSuggestion) step.aiSuggestion = input.aiSuggestion;
    if (input.reassemblyWarning) step.reassemblyWarning = input.reassemblyWarning;
    if (input.changeScore !== undefined) step.changeScore = input.changeScore;
    await db.steps.add(step);
    await db.sessions.update(input.sessionId, { updatedAt: timestamp });
    return step;
  });
  return created;
}

export async function getStep(id: UUID): Promise<Step | undefined> {
  return db.steps.get(id);
}

export function sortSteps(steps: readonly Step[]): Step[] {
  return [...steps].sort((a, b) => a.sequence - b.sequence);
}

export async function listSteps(sessionId: UUID, includeInactive = false): Promise<Step[]> {
  const steps = await db.steps.where('sessionId').equals(sessionId).toArray();
  const filtered = includeInactive ? steps : steps.filter((s) => s.state !== 'merged' && s.state !== 'rejected');
  return sortSteps(filtered);
}

export interface StepPatch {
  confirmedAction?: string;
  operatorNotes?: string;
  isReversible?: boolean;
  reassemblyWarning?: string;
  state?: StepState;
  closeupAssetIds?: UUID[];
  afterAssetId?: UUID;
  beforeAssetId?: UUID;
  aiSuggestion?: AIStepAnalysis;
  updatedAt?: string;
}

/** Dexie's UpdateSpec does not accept explicit undefined under exactOptionalPropertyTypes. */
function asStepUpdate(patch: StepPatch): UpdateSpec<Step> {
  return patch as UpdateSpec<Step>;
}

export async function updateStep(id: UUID, patch: StepPatch): Promise<void> {
  await db.steps.update(id, asStepUpdate({ ...patch, updatedAt: nowIso() }));
  const step = await db.steps.get(id);
  if (step) await touchSession(step.sessionId);
}

export interface ConfirmStepInput {
  action: string;
  notes: string;
  isReversible: boolean;
  reassemblyWarning: string;
  edited: boolean;
}

/** Explicit operator confirmation. Never called automatically. */
export async function confirmStep(id: UUID, input: ConfirmStepInput): Promise<void> {
  const patch: StepPatch = {
    confirmedAction: input.action.trim(),
    operatorNotes: input.notes.trim(),
    isReversible: input.isReversible,
    state: input.edited ? 'edited' : 'confirmed',
    reassemblyWarning: input.reassemblyWarning.trim(),
  };
  await updateStep(id, patch);
}

export async function rejectStep(id: UUID): Promise<void> {
  const step = await db.steps.get(id);
  if (!step) return;
  await db.transaction('rw', [db.steps, db.evidence, db.parts, db.sessions], async () => {
    await db.steps.update(id, { state: 'rejected', updatedAt: nowIso() });
    await flagOrphans(step.sessionId);
  });
  await touchSession(step.sessionId);
}

export async function attachAiSuggestion(id: UUID, suggestion: AIStepAnalysis): Promise<void> {
  await db.steps.update(id, { aiSuggestion: suggestion, updatedAt: nowIso() });
}

export async function addCloseupAsset(stepId: UUID, asset: EvidenceAsset): Promise<void> {
  const step = await db.steps.get(stepId);
  if (!step) return;
  const next = [...step.closeupAssetIds, asset.id];
  await db.steps.update(stepId, { closeupAssetIds: next, updatedAt: nowIso() });
}

export async function removeCloseupAsset(stepId: UUID, assetId: UUID): Promise<void> {
  const step = await db.steps.get(stepId);
  if (!step) return;
  const next = step.closeupAssetIds.filter((id) => id !== assetId);
  await db.transaction('rw', [db.steps, db.evidence], async () => {
    await db.steps.update(stepId, { closeupAssetIds: next, updatedAt: nowIso() });
    await flagOrphans(step.sessionId);
  });
}

/**
 * Merge a step into the previous live step: the previous step's `after` image
 * becomes this step's `after` image, parts re-point to the previous step, and
 * the merged step is flagged 'merged' (its evidence is kept, flagged orphaned
 * when unreferenced).
 */
export async function mergeStepWithPrevious(sessionId: UUID, stepId: UUID): Promise<Step | null> {
  const live = await listSteps(sessionId);
  const index = live.findIndex((s) => s.id === stepId);
  if (index <= 0) return null;
  const current = live[index];
  const previous = live[index - 1];
  if (!current || !previous) return null;

  const merged = await db.transaction('rw', [db.steps, db.evidence, db.parts, db.sessions], async () => {
    const timestamp = nowIso();
    const closeups = Array.from(new Set([...previous.closeupAssetIds, ...current.closeupAssetIds]));
    const patch: StepPatch = {
      afterAssetId: current.afterAssetId,
      closeupAssetIds: closeups,
      updatedAt: timestamp,
    };
    if (current.reassemblyWarning) patch.reassemblyWarning = current.reassemblyWarning;
    if (!current.isReversible) patch.isReversible = false;
    await db.steps.update(previous.id, asStepUpdate(patch));
    await db.steps.update(current.id, asStepUpdate({ state: 'merged', updatedAt: timestamp }));
    const movedParts = await db.parts.where('sourceStepId').equals(current.id).toArray();
    for (const part of movedParts) {
      await db.parts.update(part.id, { sourceStepId: previous.id });
    }
    await db.sessions.update(sessionId, { updatedAt: timestamp });
    await flagOrphans(sessionId);
    return db.steps.get(previous.id);
  });
  return merged ?? null;
}

// ---------------------------------------------------------------------------
// Parts ledger
// ---------------------------------------------------------------------------

export interface NewPartInput {
  sessionId: UUID;
  sourceStepId: UUID;
  label: string;
  partType: PartType;
  quantity: number | null;
  trayCellCode: string;
  sourceRegion?: NormalizedROI;
  verificationState?: VerificationState;
}

export async function addPart(input: NewPartInput): Promise<PartRecord> {
  const part: PartRecord = {
    id: uuid(),
    sessionId: input.sessionId,
    sourceStepId: input.sourceStepId,
    label: input.label.trim(),
    partType: input.partType,
    quantity: input.quantity,
    trayCellCode: input.trayCellCode,
    verificationState: input.verificationState ?? 'user_confirmed',
    reconciledInReassembly: false,
  };
  if (input.sourceRegion) part.sourceRegion = input.sourceRegion;
  await db.parts.add(part);
  await touchSession(input.sessionId);
  return part;
}

export interface PartPatch {
  label?: string;
  partType?: PartType;
  quantity?: number | null;
  trayCellCode?: string;
  verificationState?: VerificationState;
  reconciledInReassembly?: boolean;
  sourceStepId?: UUID;
}

export async function updatePart(id: UUID, patch: PartPatch): Promise<void> {
  await db.parts.update(id, patch);
  const part = await db.parts.get(id);
  if (part) await touchSession(part.sessionId);
}

export async function deletePart(id: UUID): Promise<void> {
  const part = await db.parts.get(id);
  await db.parts.delete(id);
  if (part) await touchSession(part.sessionId);
}

export async function listParts(sessionId: UUID): Promise<PartRecord[]> {
  const parts = await db.parts.where('sessionId').equals(sessionId).toArray();
  return parts.sort((a, b) => a.trayCellCode.localeCompare(b.trayCellCode));
}

export async function listPartsForStep(stepId: UUID): Promise<PartRecord[]> {
  return db.parts.where('sourceStepId').equals(stepId).toArray();
}

export async function setPartReconciled(id: UUID, value: boolean): Promise<void> {
  await updatePart(id, { reconciledInReassembly: value });
}

// ---------------------------------------------------------------------------
// Dependencies
// ---------------------------------------------------------------------------

export interface NewDependencyInput {
  sessionId: UUID;
  fromStepId: UUID;
  toStepId: UUID;
  dependencyType: ActionDependency['dependencyType'];
  note: string;
}

export async function addDependency(input: NewDependencyInput): Promise<ActionDependency> {
  const dependency: ActionDependency = {
    id: uuid(),
    sessionId: input.sessionId,
    fromStepId: input.fromStepId,
    toStepId: input.toStepId,
    dependencyType: input.dependencyType,
    note: input.note,
  };
  await db.dependencies.add(dependency);
  await touchSession(input.sessionId);
  return dependency;
}

export async function deleteDependency(id: UUID): Promise<void> {
  await db.dependencies.delete(id);
}

export async function listDependencies(sessionId: UUID): Promise<ActionDependency[]> {
  return db.dependencies.where('sessionId').equals(sessionId).toArray();
}

// ---------------------------------------------------------------------------
// Archive assembly / restore (zip packaging lives in exportBundle.ts)
// ---------------------------------------------------------------------------

export interface SessionArchiveBundle {
  archive: SessionArchive;
  assets: EvidenceAsset[];
}

export async function buildSessionArchive(sessionId: UUID): Promise<SessionArchiveBundle | null> {
  const session = await db.sessions.get(sessionId);
  if (!session) return null;
  const steps = sortSteps(await db.steps.where('sessionId').equals(sessionId).toArray());
  const parts = await listParts(sessionId);
  const dependencies = await listDependencies(sessionId);
  const assets = await listSessionAssets(sessionId);
  const archive: SessionArchive = {
    schemaVersion: 1,
    exportedAt: nowIso(),
    app: 'ulto',
    session,
    steps,
    parts,
    dependencies,
  };
  return { archive, assets };
}

/** Restore a validated archive and its binary blobs. Existing session ids are replaced. */
export async function restoreSessionArchive(archive: SessionArchive, assets: EvidenceAsset[]): Promise<Session> {
  const sessionId = archive.session.id;
  await deleteSession(sessionId);
  await db.transaction('rw', [db.sessions, db.evidence, db.steps, db.parts, db.dependencies], async () => {
    await db.sessions.add(archive.session);
    if (assets.length > 0) await db.evidence.bulkAdd(assets);
    if (archive.steps.length > 0) await db.steps.bulkAdd(archive.steps);
    if (archive.parts.length > 0) await db.parts.bulkAdd(archive.parts);
    if (archive.dependencies.length > 0) await db.dependencies.bulkAdd(archive.dependencies);
  });
  return archive.session;
}
