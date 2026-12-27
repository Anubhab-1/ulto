import {
  AlertTriangle,
  ArrowUpToLine,
  Camera,
  Check,
  CheckCheck,
  ChevronRight,
  GitCompareArrows,
  ImagePlus,
  Layers,
  Loader2,
  PencilLine,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addCloseupAsset,
  addEvidenceAsset,
  confirmStep,
  getSession,
  listParts,
  listSteps,
  mergeStepWithPrevious,
  rejectStep,
} from '../../db/repositories';
import { exportSessionZip } from '../../db/exportBundle';
import type { PartRecord, Session, Step } from '../../types/models';
import { compressImageToJpeg, downloadBlob, getAssetObjectUrl, MAX_STILL_EDGE, STILL_JPEG_QUALITY } from '../../utils/blobUtils';
import { useCrossRef, setCrossRef } from '../common/crossRef';
import { EvidenceImage } from '../common/EvidenceImage';
import { partSummary, stepStatusBadge, stepTitle, TONE_CLASS, TRIGGER_LABELS } from '../common/stepMeta';
import { StepComparisonSlider } from './StepComparisonSlider';
import { StepEditModal } from './StepEditModal';
import type { ViewName } from '../../app/routes';

interface StepTimelineViewProps {
  sessionId: string;
  onNavigate: (view: ViewName) => void;
}

export function StepTimelineView({ sessionId, onNavigate }: StepTimelineViewProps) {
  const [session, setSession] = useState<Session | null>(null);
  const [steps, setSteps] = useState<Step[]>([]);
  const [parts, setParts] = useState<PartRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingStep, setEditingStep] = useState<Step | null>(null);
  const [comparingStep, setComparingStep] = useState<Step | null>(null);
  const [busyStepId, setBusyStepId] = useState<string | null>(null);
  const [confirmMergeId, setConfirmMergeId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'danger' | 'info'; text: string } | null>(null);
  const [pendingCloseupStepId, setPendingCloseupStepId] = useState<string | null>(null);
  const crossRef = useCrossRef();
  const cardRefs = useRef<Record<string, HTMLLIElement | null>>({});
  const closeupInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const [loadedSession, loadedSteps, loadedParts] = await Promise.all([
      getSession(sessionId),
      listSteps(sessionId),
      listParts(sessionId),
    ]);
    setSession(loadedSession ?? null);
    setSteps(loadedSteps);
    setParts(loadedParts);
    setLoading(false);
  }, [sessionId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Scroll to the step selected from the tray grid.
  useEffect(() => {
    if (!crossRef.stepId) return;
    const node = cardRefs.current[crossRef.stepId];
    if (node) node.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [crossRef.stepId, steps.length]);

  const partsByStep = useMemo(() => {
    const map = new Map<string, PartRecord[]>();
    for (const part of parts) {
      const list = map.get(part.sourceStepId) ?? [];
      list.push(part);
      map.set(part.sourceStepId, list);
    }
    return map;
  }, [parts]);

  const confirmedCount = steps.filter((s) => s.state === 'confirmed' || s.state === 'edited').length;
  const unconfirmedCount = steps.filter((s) => s.state === 'candidate').length;

  const quickConfirm = async (step: Step): Promise<void> => {
    setBusyStepId(step.id);
    setNotice(null);
    try {
      const aiTitle = step.aiSuggestion?.observed_action.trim() ?? '';
      const title = step.confirmedAction.trim() || aiTitle || `Step ${step.sequence}: physical change`;
      await confirmStep(step.id, {
        action: title,
        notes: step.operatorNotes,
        isReversible: step.isReversible,
        reassemblyWarning: step.reassemblyWarning ?? '',
        edited: false,
      });
      await load();
      setNotice({ tone: 'success', text: `Step ${step.sequence} confirmed.` });
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Could not confirm the step.' });
    } finally {
      setBusyStepId(null);
    }
  };

  const handleReject = async (step: Step): Promise<void> => {
    setBusyStepId(step.id);
    setNotice(null);
    try {
      await rejectStep(step.id);
      await load();
      setNotice({ tone: 'info', text: `Step ${step.sequence} rejected. Its images stay in the local store until the session is deleted.` });
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Could not reject the step.' });
    } finally {
      setBusyStepId(null);
    }
  };

  const handleMerge = async (step: Step): Promise<void> => {
    setBusyStepId(step.id);
    setNotice(null);
    try {
      const merged = await mergeStepWithPrevious(sessionId, step.id);
      await load();
      setConfirmMergeId(null);
      if (merged) setNotice({ tone: 'success', text: `Step ${step.sequence} merged into step ${merged.sequence}.` });
      else setNotice({ tone: 'info', text: 'The first step cannot be merged into a previous step.' });
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Could not merge the step.' });
    } finally {
      setBusyStepId(null);
    }
  };

  const handleCloseupFile = async (file: File): Promise<void> => {
    const stepId = pendingCloseupStepId;
    if (!stepId || !session) return;
    setPendingCloseupStepId(null);
    setBusyStepId(stepId);
    setNotice(null);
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
      await addCloseupAsset(stepId, asset);
      await load();
      setNotice({ tone: 'success', text: 'Close-up photo attached to the step.' });
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Could not attach the close-up photo.' });
    } finally {
      setBusyStepId(null);
    }
  };

  const handleExport = async (): Promise<void> => {
    if (!session) return;
    try {
      const exported = await exportSessionZip(session.id);
      downloadBlob(exported.blob, exported.filename);
      setNotice({ tone: 'success', text: `Exported ${exported.filename}.` });
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Export failed.' });
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 px-4 py-24 text-sm text-muted">
        <Loader2 size={18} className="animate-spin" /> Loading timeline…
      </div>
    );
  }

  if (!session) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="text-xl font-bold text-ink">Session not found</h1>
        <button type="button" className="btn-primary mt-4" onClick={() => onNavigate('home')}>
          Back to sessions
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-5 sm:px-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-bold tracking-[0.18em] text-accent uppercase">Disassembly timeline</p>
          <h1 className="truncate text-xl font-extrabold tracking-tight text-ink sm:text-2xl">{session.title}</h1>
          <p className="mt-0.5 text-xs text-muted">
            {steps.length} step{steps.length === 1 ? '' : 's'} · {confirmedCount} confirmed
            {unconfirmedCount > 0 ? ` · ${unconfirmedCount} awaiting review` : ''} · {parts.length} part
            {parts.length === 1 ? '' : 's'} in tray
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {session.captureMode === 'live' ? (
            <button type="button" className="btn-secondary min-h-11 px-3 text-sm" onClick={() => onNavigate('capture')}>
              <Camera size={16} />
              Capture
            </button>
          ) : null}
          <button type="button" className="btn-secondary min-h-11 px-3 text-sm" onClick={() => onNavigate('parts')}>
            <Layers size={16} />
            Tray grid
          </button>
          <button
            type="button"
            className="btn-primary min-h-11 px-3 text-sm"
            onClick={() => onNavigate('reassembly')}
            disabled={confirmedCount === 0}
            title={confirmedCount === 0 ? 'Confirm at least one step first' : 'Open reverse reassembly mode'}
          >
            <ChevronRight size={16} />
            Reverse reassembly
          </button>
        </div>
      </div>

      {notice ? (
        <div
          role="status"
          className={`mb-4 rounded-xl px-3.5 py-2.5 text-sm font-medium ${
            notice.tone === 'success'
              ? 'bg-success-soft text-success'
              : notice.tone === 'danger'
                ? 'bg-danger-soft text-danger'
                : 'bg-card text-ink'
          }`}
        >
          {notice.text}
        </div>
      ) : null}

      {steps.length === 0 ? (
        <div className="card-muted p-8 text-center">
          <p className="text-base font-semibold text-ink">No steps recorded yet.</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted">
            {session.captureMode === 'live'
              ? 'Open Live Capture. The edge engine suggests a step after each settled change and you confirm it.'
              : 'This video session has no extracted steps. Upload a video from the home screen.'}
          </p>
          {session.captureMode === 'live' ? (
            <button type="button" className="btn-primary mt-4" onClick={() => onNavigate('capture')}>
              <Camera size={17} /> Open Live Capture
            </button>
          ) : null}
        </div>
      ) : (
        <ol className="space-y-4">
          {steps.map((step, index) => {
            const badge = stepStatusBadge(step);
            const stepParts = partsByStep.get(step.id) ?? [];
            const isSelected = crossRef.stepId === step.id;
            const isCandidate = step.state === 'candidate';
            const busy = busyStepId === step.id;
            const ai = step.aiSuggestion;
            const titleIsEditedFromAi = ai != null && step.confirmedAction.trim() !== '' && step.confirmedAction.trim() !== ai.observed_action.trim();
            return (
              <li
                key={step.id}
                ref={(node) => {
                  cardRefs.current[step.id] = node;
                }}
                className={`card overflow-hidden transition-shadow ${isSelected ? 'ring-2 ring-accent shadow-lg' : ''}`}
                onClick={() => setCrossRef({ stepId: step.id, cellCode: stepParts[0]?.trayCellCode ?? null })}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-card px-4 py-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ink text-xs font-extrabold text-white">
                      {step.sequence}
                    </span>
                    <span className="badge border border-line bg-white text-muted">{TRIGGER_LABELS[step.triggerSource]}</span>
                    <span className={`badge ${TONE_CLASS[badge.tone]}`}>
                      {badge.tone === 'success' ? <CheckCheck size={13} /> : badge.tone === 'danger' ? <AlertTriangle size={13} /> : null}
                      {badge.label}
                    </span>
                    {titleIsEditedFromAi ? <span className="badge bg-card text-muted">AI edited</span> : null}
                  </div>
                  <button
                    type="button"
                    className="btn-ghost min-h-9 rounded-lg px-2.5 py-1 text-xs"
                    onClick={(event) => {
                      event.stopPropagation();
                      setComparingStep(step);
                    }}
                  >
                    <GitCompareArrows size={15} />
                    Compare
                  </button>
                </div>

                <div className="grid gap-3 p-4 sm:grid-cols-[220px_minmax(0,1fr)]">
                  <button
                    type="button"
                    className="group relative grid grid-cols-2 gap-1.5 overflow-hidden rounded-xl border border-line text-left"
                    onClick={(event) => {
                      event.stopPropagation();
                      setComparingStep(step);
                    }}
                    aria-label={`Open before/after comparison for step ${step.sequence}`}
                  >
                    <EvidenceImage assetId={step.beforeAssetId} alt="Before" label="Before" className="aspect-[4/3]" />
                    <EvidenceImage assetId={step.afterAssetId} alt="After" label="After" className="aspect-[4/3]" />
                    <span className="absolute inset-0 hidden items-center justify-center bg-ink/40 text-xs font-bold text-white group-hover:flex">
                      Open split slider
                    </span>
                  </button>

                  <div className="min-w-0">
                    <h2 className="text-base font-bold leading-snug text-ink">{stepTitle(step)}</h2>
                    {step.operatorNotes ? <p className="mt-1 text-sm text-muted">{step.operatorNotes}</p> : null}

                    {ai && isCandidate ? (
                      <div className="mt-2 space-y-1 rounded-xl bg-card p-2.5 text-xs text-muted">
                        <p className="flex items-center gap-1 font-bold text-muted uppercase">
                          <Sparkles size={12} /> AI suggestion — unconfirmed
                        </p>
                        {ai.visible_changes.length > 0 ? (
                          <ul className="list-disc pl-4 text-ink">
                            {ai.visible_changes.map((c, i) => (
                              <li key={i}>{c}</li>
                            ))}
                          </ul>
                        ) : null}
                        <p>
                          <span className="font-semibold text-ink">Fasteners: </span>
                          {ai.fastener_observation.visible_count !== null
                            ? `${ai.fastener_observation.visible_count} (${ai.fastener_observation.confidence})`
                            : 'count unknown'}{' '}
                          — {ai.fastener_observation.note}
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
                    ) : null}

                    {!step.isReversible || step.reassemblyWarning ? (
                      <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-warning-soft px-2.5 py-1.5 text-xs font-medium text-[#7a5a10]">
                        <ShieldAlert size={14} className="mt-0.5 shrink-0" />
                        {step.reassemblyWarning || 'Non-reversible step. Check before reversing.'}
                      </p>
                    ) : null}

                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                      {stepParts.length > 0 ? (
                        stepParts.map((part) => (
                          <span key={part.id} className="badge bg-accent/10 text-accent-dark">
                            {partSummary([part])}
                          </span>
                        ))
                      ) : (
                        <span className="text-muted">No tray mapping yet</span>
                      )}
                    </div>

                    {step.closeupAssetIds.length > 0 ? (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {step.closeupAssetIds.map((id) => (
                          <EvidenceImage key={id} assetId={id} alt="Close-up" className="h-14 w-14 rounded-lg border border-line" />
                        ))}
                      </div>
                    ) : null}

                    <div className="mt-3 flex flex-wrap gap-1.5" onClick={(event) => event.stopPropagation()}>
                      {isCandidate ? (
                        <button type="button" className="btn-primary min-h-10 px-3 py-1.5 text-xs" onClick={() => void quickConfirm(step)} disabled={busy}>
                          <Check size={15} /> Confirm
                        </button>
                      ) : null}
                      <button type="button" className="btn-secondary min-h-10 px-3 py-1.5 text-xs" onClick={() => setEditingStep(step)} disabled={busy}>
                        <PencilLine size={14} /> Edit
                      </button>
                      <button
                        type="button"
                        className="btn-secondary min-h-10 px-3 py-1.5 text-xs"
                        onClick={() => {
                          setPendingCloseupStepId(step.id);
                          closeupInputRef.current?.click();
                        }}
                        disabled={busy}
                      >
                        <ImagePlus size={14} /> Close-up
                      </button>
                      <button
                        type="button"
                        className="btn-secondary min-h-10 px-3 py-1.5 text-xs"
                        onClick={() => void handleMerge(step)}
                        disabled={busy || index === 0}
                        title={index === 0 ? 'The first step has no previous step' : 'Merge this step into the previous step'}
                      >
                        <ArrowUpToLine size={14} /> Merge with previous
                      </button>
                      {confirmMergeId === step.id ? null : (
                        <button
                          type="button"
                          className="btn-ghost min-h-10 px-3 py-1.5 text-xs text-danger"
                          onClick={() => {
                            if (confirmMergeId === step.id) {
                              void handleReject(step);
                            } else if (step.state === 'candidate') {
                              void handleReject(step);
                            } else {
                              setConfirmMergeId(step.id);
                              window.setTimeout(() => setConfirmMergeId((cur) => (cur === step.id ? null : cur)), 4000);
                            }
                          }}
                          disabled={busy}
                        >
                          <Trash2 size={14} />
                          {step.state === 'candidate' ? 'Discard' : confirmMergeId === step.id ? 'Tap again to reject' : 'Reject'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-card px-4 py-3">
        <p className="text-xs text-muted">Back up this session as a .zip archive (session.json + raw image blobs).</p>
        <div className="flex gap-2">
          <button type="button" className="btn-secondary min-h-10 px-3 text-sm" onClick={() => void handleExport()}>
            <Layers size={15} /> Export archive (.zip)
          </button>
          <button type="button" className="btn-secondary min-h-10 px-3 text-sm" onClick={() => onNavigate('report')}>
            <Sparkles size={15} /> Report
          </button>
        </div>
      </div>

      <input
        ref={closeupInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void handleCloseupFile(file);
        }}
      />

      {editingStep ? (
        <StepEditModal
          step={editingStep}
          session={session}
          framing="timeline"
          onClose={() => setEditingStep(null)}
          onSaved={() => {
            setEditingStep(null);
            void load();
          }}
        />
      ) : null}

      {comparingStep ? <StepComparisonSlider step={comparingStep} onClose={() => setComparingStep(null)} /> : null}
    </div>
  );
}
