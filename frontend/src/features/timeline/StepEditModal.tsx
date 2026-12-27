import { AlertTriangle, Camera, Check, ImagePlus, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  addCloseupAsset,
  addEvidenceAsset,
  addPart,
  confirmStep,
  deletePart,
  getStep,
  listPartsForStep,
  rejectStep,
  removeCloseupAsset,
  updatePart,
} from '../../db/repositories';
import type { NormalizedROI, PartRecord, PartType, Session, Step } from '../../types/models';
import { compressImageToJpeg, getAssetObjectUrl, MAX_STILL_EDGE, STILL_JPEG_QUALITY } from '../../utils/blobUtils';
import { trayCellCodes } from '../../utils/mathUtils';
import { EvidenceImage } from '../common/EvidenceImage';
import { Modal } from '../common/Modal';
import { PART_TYPES, PART_TYPE_LABELS, stepStatusBadge, stepTitle, TONE_CLASS } from '../common/stepMeta';

interface InitialPart {
  label: string;
  quantity: number | null;
  trayCellCode: string;
  partType: PartType;
}

interface PartDraft {
  key: string;
  id?: string;
  label: string;
  quantity: string;
  trayCellCode: string;
  partType: PartType;
  sourceRegion?: NormalizedROI;
}

interface StepEditModalProps {
  step: Step;
  session: Session;
  framing: 'candidate' | 'timeline';
  initialPart?: InitialPart | null;
  onClose: () => void;
  onSaved: (step: Step) => void;
}

const DEFAULT_WARNING = 'Non-reversible action observed (adhesive, snap-stress, heat-stake, or possible damage). Inspect before reversing.';

let draftKeyCounter = 0;
function nextKey(): string {
  draftKeyCounter += 1;
  return `part-draft-${draftKeyCounter}`;
}

function toDraft(part: PartRecord): PartDraft {
  const draft: PartDraft = {
    key: nextKey(),
    id: part.id,
    label: part.label,
    quantity: part.quantity !== null ? String(part.quantity) : '',
    trayCellCode: part.trayCellCode,
    partType: part.partType,
  };
  if (part.sourceRegion) draft.sourceRegion = part.sourceRegion;
  return draft;
}

export function StepEditModal({ step, session, framing, initialPart, onClose, onSaved }: StepEditModalProps) {
  const ai = step.aiSuggestion;
  const cells = useMemo(
    () => trayCellCodes(session.trayGridConfig.rows, session.trayGridConfig.cols),
    [session.trayGridConfig],
  );

  const [title, setTitle] = useState(step.confirmedAction || ai?.observed_action || '');
  const [notes, setNotes] = useState(step.operatorNotes);
  const [reversible, setReversible] = useState(step.isReversible);
  const [warning, setWarning] = useState(step.reassemblyWarning ?? '');
  const [partRows, setPartRows] = useState<PartDraft[]>([]);
  const [originalParts, setOriginalParts] = useState<PartRecord[]>([]);
  const [closeupIds, setCloseupIds] = useState<string[]>(step.closeupAssetIds);
  const [loadingParts, setLoadingParts] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    void listPartsForStep(step.id).then((parts) => {
      if (cancelled) return;
      const rows = parts.map(toDraft);
      if (initialPart && framing === 'candidate' && !rows.some((r) => r.label === initialPart.label && r.trayCellCode === initialPart.trayCellCode)) {
        rows.push({
          key: nextKey(),
          label: initialPart.label,
          quantity: initialPart.quantity !== null ? String(initialPart.quantity) : '',
          trayCellCode: initialPart.trayCellCode,
          partType: initialPart.partType,
        });
      }
      setOriginalParts(parts);
      setPartRows(rows);
      setLoadingParts(false);
    });
    return () => {
      cancelled = true;
    };
  }, [step.id, initialPart, framing]);

  const badge = stepStatusBadge(step);
  const titleIsEditedFromAi = ai != null && title.trim() !== '' && title.trim() !== ai.observed_action.trim();

  const updateRow = (key: string, patch: Partial<PartDraft>): void => {
    setPartRows((rows) => rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  };

  const attachCloseup = async (file: File): Promise<void> => {
    setUploading(true);
    setError(null);
    try {
      const compressed = await compressImageToJpeg(file, MAX_STILL_EDGE, STILL_JPEG_QUALITY);
      const asset = await addEvidenceAsset({
        sessionId: session.id,
        blob: compressed.blob,
        width: compressed.width,
        height: compressed.height,
        kind: 'closeup',
      });
      getAssetObjectUrl(asset.id, asset.blob);
      await addCloseupAsset(step.id, asset);
      setCloseupIds((prev) => [...prev, asset.id]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not attach the close-up photo.');
    } finally {
      setUploading(false);
    }
  };

  const detachCloseup = async (assetId: string): Promise<void> => {
    await removeCloseupAsset(step.id, assetId).catch(() => undefined);
    setCloseupIds((prev) => prev.filter((id) => id !== assetId));
  };

  const handleSave = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const aiTitle = ai?.observed_action.trim() ?? '';
      const finalTitle = title.trim() || aiTitle || `Step ${step.sequence}: physical change`;
      const wasCandidate = step.state === 'candidate';
      let nextState: Step['state'] = step.state;
      if (wasCandidate) {
        nextState = ai !== null && finalTitle !== aiTitle ? 'edited' : 'confirmed';
      }
      const warningText = reversible ? '' : warning.trim() || DEFAULT_WARNING;
      await confirmStep(step.id, {
        action: finalTitle,
        notes: notes.trim(),
        isReversible: reversible,
        reassemblyWarning: warningText,
        edited: nextState === 'edited',
      });

      // Parts ledger reconciliation for this step.
      const keptIds = new Set<string>();
      for (const row of partRows) {
        const label = row.label.trim();
        if (!label) continue;
        const qtyNum = Number.parseInt(row.quantity, 10);
        const quantity = Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : null;
        if (row.id) {
          keptIds.add(row.id);
          await updatePart(row.id, {
            label,
            quantity,
            trayCellCode: row.trayCellCode,
            partType: row.partType,
            verificationState: 'user_confirmed',
          });
        } else {
          await addPart({
            sessionId: session.id,
            sourceStepId: step.id,
            label,
            partType: row.partType,
            quantity,
            trayCellCode: row.trayCellCode,
            verificationState: 'user_confirmed',
            ...(row.sourceRegion ? { sourceRegion: row.sourceRegion } : {}),
          });
        }
      }
      for (const original of originalParts) {
        if (!keptIds.has(original.id)) await deletePart(original.id);
      }

      const updated = await getStep(step.id);
      if (!updated) throw new Error('Step not found after save.');
      onSaved(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the step.');
    } finally {
      setBusy(false);
    }
  };

  const handleReject = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await rejectStep(step.id);
      const updated = await getStep(step.id);
      if (!updated) throw new Error('Step not found after reject.');
      onSaved(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reject the step.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={framing === 'candidate' ? `Edit & confirm · Step ${step.sequence}` : `Edit step ${step.sequence}`}
      subtitle={stepTitle(step)}
      onClose={onClose}
      size="lg"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button type="button" className="btn-ghost min-h-11 text-danger" onClick={() => void handleReject()} disabled={busy}>
            <Trash2 size={16} />
            {framing === 'candidate' ? 'Reject candidate' : 'Reject step'}
          </button>
          <div className="flex flex-1 justify-end gap-2">
            <button type="button" className="btn-secondary min-h-11" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button type="button" className="btn-primary min-h-11" onClick={() => void handleSave()} disabled={busy}>
              <Check size={17} />
              {framing === 'candidate' ? 'Confirm & save' : 'Save changes'}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`badge ${TONE_CLASS[badge.tone]}`}>{badge.label}</span>
          {titleIsEditedFromAi ? <span className="badge bg-warning-soft text-[#7a5a10]">Edited from AI suggestion</span> : null}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <EvidenceImage assetId={step.beforeAssetId} alt="Before the step" label="Before" className="aspect-video rounded-xl border border-line" />
          <EvidenceImage assetId={step.afterAssetId} alt="After the step" label="After" className="aspect-video rounded-xl border border-line" />
        </div>

        {ai ? (
          <details className="rounded-xl border border-line bg-card/60 p-3 text-sm">
            <summary className="flex cursor-pointer items-center gap-1.5 text-xs font-bold tracking-wide text-muted uppercase">
              <Sparkles size={14} /> AI suggestion (advisory) · {ai.model_used}
              {ai.is_mock ? ' (mock)' : ''}
            </summary>
            <div className="mt-2 space-y-1.5 text-xs text-muted">
              <p>
                <span className="font-semibold text-ink">Observed: </span>
                {ai.observed_action}
              </p>
              {ai.visible_changes.length > 0 ? (
                <ul className="list-disc pl-4">
                  {ai.visible_changes.map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
              ) : null}
              <p>
                <span className="font-semibold text-ink">Fasteners: </span>
                {ai.fastener_observation.visible_count !== null ? `${ai.fastener_observation.visible_count} (${ai.fastener_observation.confidence})` : 'count unknown'} — {ai.fastener_observation.note}
              </p>
              <p>
                <span className="font-semibold text-ink">Suggested reverse: </span>
                {ai.suggested_reassembly}
              </p>
              {ai.uncertainties.length > 0 ? (
                <p className="rounded-lg bg-warning-soft px-2 py-1.5 text-[#7a5a10]">
                  <span className="font-bold">Uncertainties: </span>
                  {ai.uncertainties.join(' · ')}
                </p>
              ) : null}
            </div>
          </details>
        ) : null}

        <div>
          <label className="field-label" htmlFor="edit-title">
            Confirmed action {titleIsEditedFromAi ? <span className="font-normal text-warning">· edited from AI</span> : null}
          </label>
          <input
            id="edit-title"
            className="field-input"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="What changed? e.g. Top cover lifted from chassis"
            maxLength={140}
          />
        </div>

        <div>
          <label className="field-label" htmlFor="edit-notes">
            Operator notes
          </label>
          <textarea
            id="edit-notes"
            className="field-input min-h-20"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Observations, orientation, torque-free notes, cable routing…"
            rows={2}
            maxLength={600}
          />
        </div>

        <div className="space-y-2 rounded-xl border border-line p-3">
          <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-ink">
            <input
              type="checkbox"
              className="h-5 w-5 accent-[#16A34A]"
              checked={reversible}
              onChange={(event) => setReversible(event.target.checked)}
            />
            This step is reversible (no adhesive, destructive force or broken clips)
          </label>
          {!reversible ? (
            <div>
              <label className="field-label" htmlFor="edit-warning">
                Reassembly warning
              </label>
              <input
                id="edit-warning"
                className="field-input"
                value={warning}
                onChange={(event) => setWarning(event.target.value)}
                placeholder={DEFAULT_WARNING}
                maxLength={200}
              />
              <p className="mt-1 flex items-center gap-1 text-xs text-[#7a5a10]">
                <AlertTriangle size={13} /> Shown as a hazard banner in Reverse Reassembly Mode.
              </p>
            </div>
          ) : null}
        </div>

        {/* Close-up photos */}
        <div className="rounded-xl border border-line p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="field-label mb-0">Close-up / macro photos</span>
            <button
              type="button"
              className="btn-secondary min-h-10 px-3 text-xs"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
            >
              <ImagePlus size={15} />
              {uploading ? 'Attaching…' : 'Attach close-up'}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void attachCloseup(file);
              }}
            />
          </div>
          {closeupIds.length === 0 ? (
            <p className="mt-2 flex items-center gap-1.5 text-xs text-muted">
              <Camera size={13} /> No macro photos attached yet.
            </p>
          ) : (
            <div className="mt-2 grid grid-cols-3 gap-2">
              {closeupIds.map((id) => (
                <div key={id} className="relative">
                  <EvidenceImage assetId={id} alt="Close-up" className="aspect-square rounded-lg border border-line" />
                  <button
                    type="button"
                    className="absolute top-1 right-1 flex h-7 w-7 items-center justify-center rounded-full bg-ink/80 text-white"
                    aria-label="Remove close-up"
                    onClick={() => void detachCloseup(id)}
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Parts ledger rows */}
        <div className="rounded-xl border border-line p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="field-label mb-0">Parts removed in this step</span>
            <button
              type="button"
              className="btn-secondary min-h-10 px-3 text-xs"
              onClick={() =>
                setPartRows((rows) => [
                  ...rows,
                  { key: nextKey(), label: '', quantity: '1', trayCellCode: cells[0] ?? 'A1', partType: 'fastener_group' },
                ])
              }
            >
              <Plus size={15} />
              Add part
            </button>
          </div>
          {loadingParts ? (
            <p className="mt-2 text-xs text-muted">Loading parts…</p>
          ) : partRows.length === 0 ? (
            <p className="mt-2 text-xs text-muted">
              No parts mapped. A step can have several part groups, each stored in one tray cell.
            </p>
          ) : (
            <div className="mt-2 space-y-2">
              {partRows.map((row) => (
                <div key={row.key} className="grid grid-cols-2 gap-2 rounded-lg bg-card p-2 sm:grid-cols-12">
                  <input
                    className="field-input min-h-11 px-2 py-2 text-sm sm:col-span-4"
                    value={row.label}
                    onChange={(event) => updateRow(row.key, { label: event.target.value })}
                    placeholder="Part label (e.g. Housing screws)"
                    aria-label="Part label"
                    maxLength={60}
                  />
                  <input
                    type="number"
                    min={1}
                    max={999}
                    inputMode="numeric"
                    className="field-input min-h-11 px-2 py-2 text-sm sm:col-span-2"
                    value={row.quantity}
                    onChange={(event) => updateRow(row.key, { quantity: event.target.value })}
                    placeholder="Qty"
                    aria-label="Quantity"
                  />
                  <select
                    className="field-input min-h-11 px-2 py-2 text-sm sm:col-span-2"
                    value={row.trayCellCode}
                    onChange={(event) => updateRow(row.key, { trayCellCode: event.target.value })}
                    aria-label="Tray cell"
                  >
                    {cells.map((code) => (
                      <option key={code} value={code}>
                        {code}
                      </option>
                    ))}
                  </select>
                  <select
                    className="field-input min-h-11 px-2 py-2 text-sm sm:col-span-3"
                    value={row.partType}
                    onChange={(event) => updateRow(row.key, { partType: event.target.value as PartType })}
                    aria-label="Part type"
                  >
                    {PART_TYPES.map((type) => (
                      <option key={type} value={type}>
                        {PART_TYPE_LABELS[type]}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn-ghost min-h-11 px-2 text-danger sm:col-span-1"
                    aria-label="Remove part row"
                    onClick={() => setPartRows((rows) => rows.filter((r) => r.key !== row.key))}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {error ? (
          <p className="rounded-xl bg-danger-soft px-3 py-2 text-sm font-medium text-danger" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
