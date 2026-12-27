import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Loader2,
  PencilLine,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect } from 'react';
import type { AIStepAnalysis, PartType, TriggerSource } from '../../types/models';

import { PART_TYPES, PART_TYPE_LABELS, TRIGGER_LABELS } from '../common/stepMeta';
import { EvidenceImage } from '../common/EvidenceImage';

export interface CandidateDraft {
  title: string;
  notes: string;
  reversible: boolean;
  cell: string;
  partLabel: string;
  partQty: string;
  partType: PartType;
}

export interface CandidateInfo {
  stepId: string;
  sequence: number;
  beforeAssetId: string;
  afterAssetId: string;
  beforeBlob: Blob;
  afterBlob: Blob;
  ai: AIStepAnalysis | null;
  aiStatus: 'pending' | 'done' | 'failed';
  aiError: string | null;
  source: TriggerSource;
  changeScore: number;
  previousStepsSummary: string;
}

interface CandidateCardProps {
  candidate: CandidateInfo;
  draft: CandidateDraft;
  cells: string[];
  occupiedCells: Record<string, string>;
  onDraftChange: (patch: Partial<CandidateDraft>) => void;
  onConfirm: () => void;
  onEditDetails: () => void;
  onDiscard: () => void;
  saving: boolean;
}

export function CandidateCard({
  candidate,
  draft,
  cells,
  occupiedCells,
  onDraftChange,
  onConfirm,
  onEditDetails,
  onDiscard,
  saving,
}: CandidateCardProps) {
  const ai = candidate.ai;

  // Prefill the title from the AI suggestion until the operator types their own.
  useEffect(() => {
    if (ai && draft.title.trim() === '') {
      onDraftChange({ title: ai.observed_action });
    }
  }, [ai, draft.title, onDraftChange]);

  // Default the reversibility checkbox from the AI flag the first time it arrives.
  useEffect(() => {
    if (ai && !ai.reversible_flag) onDraftChange({ reversible: false });
  }, [ai, onDraftChange]);

  const titleIsEdited = ai !== null && draft.title.trim() !== '' && draft.title.trim() !== ai.observed_action.trim();
  const badge = ai
    ? ai.review_required
      ? { label: 'Needs Review', className: 'bg-danger-soft text-danger' }
      : { label: 'AI Suggestion — Unconfirmed', className: 'bg-warning-soft text-[#7a5a10]' }
    : { label: 'Candidate — Unconfirmed', className: 'bg-warning-soft text-[#7a5a10]' };

  return (
    <section
      className="animate-slide-up pointer-events-auto mx-auto w-full max-w-3xl overflow-hidden rounded-2xl border border-line bg-white shadow-2xl"
      aria-label={`Candidate step ${candidate.sequence}`}
    >
      <div className="flex items-center justify-between gap-2 border-b border-line bg-card px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-sm font-extrabold text-ink">Candidate · Step {candidate.sequence}</span>
          <span className="badge bg-white text-muted border border-line">{TRIGGER_LABELS[candidate.source]}</span>
          <span className={`badge ${badge.className}`}>{badge.label}</span>
        </div>
        <button
          type="button"
          className="btn-ghost min-h-9 min-w-9 rounded-lg px-2 py-1.5 text-xs"
          onClick={onDiscard}
          aria-label="Discard candidate"
        >
          <X size={18} />
        </button>
      </div>

      <div className="max-h-[52vh] overflow-y-auto px-4 py-3">
        <div className="grid grid-cols-2 gap-2">
          <EvidenceImage assetId={candidate.beforeAssetId} alt="Before the step" label="Before" className="aspect-video rounded-xl border border-line" />
          <EvidenceImage assetId={candidate.afterAssetId} alt="After the step" label="After" className="aspect-video rounded-xl border border-line" />
        </div>

        <div className="mt-3 space-y-2">
          {candidate.aiStatus === 'pending' ? (
            <p className="flex items-center gap-2 rounded-xl bg-card px-3 py-2 text-sm text-muted">
              <Loader2 size={15} className="animate-spin" /> AI is reading the change…
            </p>
          ) : null}
          {candidate.aiStatus === 'failed' ? (
            <p className="rounded-xl bg-warning-soft px-3 py-2 text-sm text-[#7a5a10]">
              AI suggestion unavailable: {candidate.aiError ?? 'offline'}. Write your own title below.
            </p>
          ) : null}

          {ai ? (
            <div className="space-y-2 rounded-xl border border-line bg-card/60 p-3 text-sm">
              <p className="flex items-center gap-1.5 text-xs font-bold tracking-wide text-muted uppercase">
                <Sparkles size={14} /> AI suggestion · {ai.model_used}
                {ai.is_mock ? ' (mock)' : ''}
              </p>
              {ai.visible_changes.length > 0 ? (
                <ul className="list-disc space-y-0.5 pl-5 text-ink">
                  {ai.visible_changes.map((change, idx) => (
                    <li key={idx}>{change}</li>
                  ))}
                </ul>
              ) : null}
              <p className="text-xs text-muted">
                <span className="font-semibold">Fasteners: </span>
                {ai.fastener_observation.visible_count !== null
                  ? `${ai.fastener_observation.visible_count} visible (${ai.fastener_observation.confidence} confidence)`
                  : 'count unknown'}{' '}
                — {ai.fastener_observation.note}
              </p>
              <p className="text-xs text-muted">
                <span className="font-semibold">Region: </span>
                {ai.affected_region_hint}
              </p>
              {ai.uncertainties.length > 0 ? (
                <div className="rounded-lg bg-warning-soft px-2.5 py-2 text-xs text-[#7a5a10]">
                  <p className="flex items-center gap-1 font-bold">
                    <AlertTriangle size={13} /> Uncertainties
                  </p>
                  <ul className="mt-0.5 list-disc pl-4">
                    {ai.uncertainties.map((u, idx) => (
                      <li key={idx}>{u}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <p className="text-xs text-muted">
                <span className="font-semibold">Suggested reverse action: </span>
                {ai.suggested_reassembly}
              </p>
              {!ai.reversible_flag ? (
                <p className="flex items-start gap-1.5 rounded-lg bg-danger-soft px-2.5 py-2 text-xs font-semibold text-danger">
                  <ShieldAlert size={14} className="mt-0.5 shrink-0" />
                  Possible non-reversible action (adhesive, snap-stress or heat-stake). Inspect before reversing.
                </p>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="mt-3 space-y-2.5">
          <div>
            <label className="field-label" htmlFor="candidate-title">
              Step title {titleIsEdited ? <span className="font-normal text-warning">· edited from AI</span> : null}
            </label>
            <input
              id="candidate-title"
              className="field-input"
              value={draft.title}
              onChange={(event) => onDraftChange({ title: event.target.value })}
              placeholder="What changed? e.g. Four chassis screws removed from rear cover"
              maxLength={140}
            />
          </div>

          <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl bg-card px-3 py-2 text-sm text-ink">
            <input
              type="checkbox"
              className="h-5 w-5 accent-[#16A34A]"
              checked={draft.reversible}
              onChange={(event) => onDraftChange({ reversible: event.target.checked })}
            />
            This step is reversible (no adhesive, destructive force or broken clips)
          </label>

          <div className="rounded-xl border border-line p-3">
            <p className="mb-2 text-xs font-bold tracking-wide text-muted uppercase">Optional: store removed parts in the tray</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-muted" htmlFor="candidate-cell">
                  Tray cell
                </label>
                <select
                  id="candidate-cell"
                  className="field-input min-h-11 px-2 py-2 text-sm"
                  value={draft.cell}
                  onChange={(event) => onDraftChange({ cell: event.target.value })}
                >
                  {cells.map((code) => (
                    <option key={code} value={code}>
                      {code}
                      {occupiedCells[code] ? ` · ${occupiedCells[code]}` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-muted" htmlFor="candidate-qty">
                  Qty
                </label>
                <input
                  id="candidate-qty"
                  type="number"
                  min={1}
                  max={999}
                  inputMode="numeric"
                  className="field-input min-h-11 px-2 py-2 text-sm"
                  value={draft.partQty}
                  onChange={(event) => onDraftChange({ partQty: event.target.value })}
                />
              </div>
              <div className="col-span-2 sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold text-muted" htmlFor="candidate-part">
                  Part label
                </label>
                <input
                  id="candidate-part"
                  className="field-input min-h-11 px-2 py-2 text-sm"
                  value={draft.partLabel}
                  onChange={(event) => onDraftChange({ partLabel: event.target.value })}
                  placeholder="e.g. Housing screws"
                  maxLength={60}
                />
              </div>
              <div className="col-span-2 sm:col-span-4">
                <label className="mb-1 block text-xs font-semibold text-muted" htmlFor="candidate-type">
                  Part type
                </label>
                <select
                  id="candidate-type"
                  className="field-input min-h-11 px-2 py-2 text-sm"
                  value={draft.partType}
                  onChange={(event) => onDraftChange({ partType: event.target.value as PartType })}
                >
                  {PART_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {PART_TYPE_LABELS[type]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <p className="mt-1.5 text-[11px] text-muted">
              Leave the label empty to skip the tray mapping. You can add parts later from the timeline.
            </p>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-line bg-card px-4 py-3">
        <button type="button" className="btn-primary min-h-12 flex-1 sm:flex-none" onClick={onConfirm} disabled={saving}>
          {saving ? <Loader2 size={17} className="animate-spin" /> : <CheckCircle2 size={17} />}
          Confirm (Enter)
        </button>
        <button type="button" className="btn-secondary min-h-12" onClick={onEditDetails} disabled={saving}>
          <PencilLine size={16} />
          Edit details
        </button>
        <button type="button" className="btn-ghost min-h-12 text-danger" onClick={onDiscard} disabled={saving}>
          <Trash2 size={16} />
          Discard
        </button>
        {draft.partLabel.trim() ? (
          <span className="ml-auto hidden items-center gap-1 text-xs text-muted sm:flex">
            <Check size={13} /> Will record {draft.partQty || '1'}x “{draft.partLabel.trim()}” in cell {draft.cell}
          </span>
        ) : null}
      </div>
    </section>
  );
}
