import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ClipboardCheck,
  Flag,
  Loader2,
  MessageSquarePlus,
  PackageCheck,
  ShieldAlert,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  getSession,
  listDependencies,
  listParts,
  listSteps,
  setPartReconciled,
  updateSession,
  updateStep,
} from '../../db/repositories';
import type { ActionDependency, PartRecord, Session, Step } from '../../types/models';
import type { ViewName } from '../../app/routes';
import { EvidenceImage } from '../common/EvidenceImage';
import { stepTitle } from '../common/stepMeta';
import { ReconciliationSummary, finalizeReassemblySession } from './ReconciliationSummary';

interface ReassemblyViewProps {
  sessionId: string;
  onNavigate: (view: ViewName) => void;
}

/** Build the inverse-operation title for a reassembly step. */
export function inverseTitle(step: Step): string {
  const suggestion = step.aiSuggestion?.suggested_reassembly.trim();
  if (suggestion) {
    return suggestion.replace(/^(suggestion|suggested)\s*[:\-]\s*/i, '');
  }
  const title = stepTitle(step);
  if (/^(reinstall|re-?attach|resecure|return|reverse)\b/i.test(title)) return title;
  return `Reverse: ${title}`;
}

export function ReassemblyStepView({ sessionId, onNavigate }: ReassemblyViewProps) {
  const [session, setSession] = useState<Session | null>(null);
  const [steps, setSteps] = useState<Step[]>([]);
  const [parts, setParts] = useState<PartRecord[]>([]);
  const [dependencies, setDependencies] = useState<ActionDependency[]>([]);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<'steps' | 'reconcile'>('steps');
  const [index, setIndex] = useState(0);
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'danger' | 'info'; text: string } | null>(null);

  const load = useCallback(async () => {
    const [loadedSession, loadedSteps, loadedParts, loadedDeps] = await Promise.all([
      getSession(sessionId),
      listSteps(sessionId),
      listParts(sessionId),
      listDependencies(sessionId),
    ]);
    setSession(loadedSession ?? null);
    setSteps(loadedSteps);
    setParts(loadedParts);
    setDependencies(loadedDeps);
    setLoading(false);
  }, [sessionId]);

  useEffect(() => {
    void load();
  }, [load]);

  const confirmed = useMemo(() => steps.filter((s) => s.state === 'confirmed' || s.state === 'edited'), [steps]);
  const reversed = useMemo(() => [...confirmed].reverse(), [confirmed]);
  const total = reversed.length;
  const safeIndex = total > 0 ? Math.min(index, total - 1) : 0;
  const current = reversed[safeIndex];

  // Mark the session as being reassembled once the mode opens with confirmed steps.
  useEffect(() => {
    if (!session || total === 0) return;
    if (session.status === 'capturing' || session.status === 'reviewing') {
      void updateSession(session.id, { status: 'reassembling' }).then(() => {
        setSession((prev) => (prev ? { ...prev, status: 'reassembling' } : prev));
      });
    }
  }, [session, total]);

  const currentParts = useMemo(
    () => (current ? parts.filter((p) => p.sourceStepId === current.id) : []),
    [parts, current],
  );
  const currentDeps = useMemo(
    () => (current ? dependencies.filter((d) => d.toStepId === current.id || d.fromStepId === current.id) : []),
    [dependencies, current],
  );

  const markPartsReconciled = useCallback(
    async (stepId: string): Promise<void> => {
      const linked = parts.filter((p) => p.sourceStepId === stepId && !p.reconciledInReassembly);
      for (const part of linked) {
        await setPartReconciled(part.id, true);
      }
    },
    [parts],
  );

  const handleCompleteStep = async (): Promise<void> => {
    if (!current) return;
    setBusy(true);
    setNotice(null);
    try {
      await markPartsReconciled(current.id);
      await load();
      if (safeIndex >= total - 1) {
        setMode('reconcile');
      } else {
        setIndex(safeIndex + 1);
        setNoteOpen(false);
        setNoteDraft('');
      }
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Could not record the completed step.' });
    } finally {
      setBusy(false);
    }
  };

  const handleBack = async (): Promise<void> => {
    const previous = reversed[safeIndex - 1];
    if (!previous) return;
    setBusy(true);
    try {
      // Moving back un-reconciles this step's parts so the audit stays honest.
      for (const part of parts.filter((p) => p.sourceStepId === current?.id && p.reconciledInReassembly)) {
        await setPartReconciled(part.id, false);
      }
      await load();
      setIndex(Math.max(0, safeIndex - 1));
      setNoteOpen(false);
      setNoteDraft('');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveNote = async (): Promise<void> => {
    if (!current) return;
    const note = noteDraft.trim();
    if (!note) return;
    setSavingNote(true);
    setNotice(null);
    try {
      const stamped = new Date().toLocaleString();
      const prefix = current.operatorNotes.trim() ? `${current.operatorNotes.trim()}\n` : '';
      await updateStep(current.id, { operatorNotes: `${prefix}[Reassembly note ${stamped}] ${note}` });
      await load();
      setNoteDraft('');
      setNoteOpen(false);
      setNotice({ tone: 'success', text: 'Reassembly note saved to the step.' });
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Could not save the note.' });
    } finally {
      setSavingNote(false);
    }
  };

  const handleFinalize = async (): Promise<void> => {
    if (!session) return;
    await finalizeReassemblySession(session.id, parts);
    setSession({ ...session, status: 'completed' });
    setNotice({ tone: 'success', text: 'Session completed. Parts audit stored. Open the report to export evidence.' });
    await load();
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 px-4 py-24 text-sm text-muted">
        <Loader2 size={18} className="animate-spin" /> Loading reassembly…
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

  if (total === 0) {
    return (
      <div className="mx-auto w-full max-w-2xl px-4 py-10">
        <div className="card-muted p-8 text-center">
          <h1 className="text-lg font-bold text-ink">No confirmed steps yet</h1>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted">
            Reverse Reassembly Mode inverts only confirmed steps. Confirm at least one step in the timeline first.
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <button type="button" className="btn-primary" onClick={() => onNavigate('timeline')}>
              Open timeline
            </button>
            {session.captureMode === 'live' ? (
              <button type="button" className="btn-secondary" onClick={() => onNavigate('capture')}>
                Open capture
              </button>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  const header = (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-[11px] font-bold tracking-[0.18em] text-accent uppercase">Verified reverse reassembly</p>
        <h1 className="truncate text-xl font-extrabold tracking-tight text-ink sm:text-2xl">{session.title}</h1>
        <p className="mt-0.5 text-xs text-muted">
          {mode === 'steps' ? `Step ${safeIndex + 1} of ${total} · in reverse order` : 'Final audit'} · {parts.length} part
          group{parts.length === 1 ? '' : 's'} in tray
          {session.status === 'completed' ? ' · session completed' : ''}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-secondary min-h-11 px-3 text-sm" onClick={() => onNavigate('timeline')}>
          Timeline
        </button>
        <button
          type="button"
          className={`min-h-11 rounded-xl border px-3 py-2 text-sm font-semibold transition-colors ${
            mode === 'reconcile' ? 'border-ink bg-ink text-white' : 'border-line bg-white text-ink hover:bg-card'
          }`}
          onClick={() => setMode('reconcile')}
        >
          <span className="inline-flex items-center gap-1.5">
            <ClipboardCheck size={16} /> Parts audit
          </span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-5 sm:px-6">
      {header}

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

      {mode === 'reconcile' ? (
        <ReconciliationSummary
          session={session}
          parts={parts}
          steps={steps}
          dependencies={dependencies}
          onBackToReassembly={() => setMode('steps')}
          onComplete={async () => {
            await handleFinalize();
          }}
        />
      ) : current ? (
        <>
          {/* Reverse-order progress */}
          <div className="mb-4">
            <div className="mb-1.5 flex items-center justify-between text-xs font-semibold text-muted">
              <span>Reverse sequence</span>
              <span className="mono">
                {safeIndex + 1} / {total}
              </span>
            </div>
            <div className="flex gap-1" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={safeIndex + 1} aria-label="Reassembly progress">
              {reversed.map((s, i) => {
                const done = i < safeIndex;
                const active = i === safeIndex;
                return (
                  <button
                    key={s.id}
                    type="button"
                    title={`Reassembly step ${i + 1} · originally disassembly step ${s.sequence}`}
                    aria-label={`Go to reassembly step ${i + 1}`}
                    onClick={() => {
                      setIndex(i);
                      setNoteOpen(false);
                    }}
                    className={`h-2.5 flex-1 rounded-full transition-colors ${
                      active ? 'bg-accent' : done ? 'bg-success' : 'bg-line hover:bg-muted/40'
                    }`}
                  />
                );
              })}
            </div>
          </div>

          {/* Target + step details */}
          <section className="card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-card px-4 py-2.5">
              <span className="flex items-center gap-2 text-sm font-extrabold text-ink">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-accent text-xs font-extrabold text-white">
                  {safeIndex + 1}
                </span>
                Reassembly step {safeIndex + 1} of {total}
              </span>
              <span className="badge border border-line bg-white text-muted">
                Inverts disassembly step {current.sequence}
              </span>
            </div>

            <div className="space-y-4 p-4 sm:p-5">
              {/* Hazard warnings */}
              {!current.isReversible || current.reassemblyWarning ? (
                <div className="flex items-start gap-2.5 rounded-xl border-2 border-warning bg-warning-soft px-3.5 py-3">
                  <ShieldAlert size={20} className="mt-0.5 shrink-0 text-warning" />
                  <div>
                    <p className="text-sm font-extrabold text-ink">Hazard warning — non-reversible step</p>
                    <p className="mt-0.5 text-sm text-ink">
                      {current.reassemblyWarning ||
                        'Adhesive, plastic snap-stress, heat-stakes or possible destructive force were observed during disassembly. Inspect carefully before reversing.'}
                    </p>
                  </div>
                </div>
              ) : null}

              {currentDeps.length > 0 ? (
                <div className="flex items-start gap-2.5 rounded-xl border border-warning/60 bg-warning-soft/60 px-3.5 py-2.5">
                  <AlertTriangle size={17} className="mt-0.5 shrink-0 text-warning" />
                  <div className="text-sm text-ink">
                    <p className="font-bold">Action dependencies</p>
                    <ul className="mt-0.5 list-disc space-y-0.5 pl-4">
                      {currentDeps.map((dep) => (
                        <li key={dep.id}>
                          <span className="font-semibold">{dep.dependencyType.replace(/_/g, ' ')}:</span> {dep.note}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              ) : null}

              <h2 className="text-xl font-extrabold leading-snug tracking-tight text-ink sm:text-2xl">{inverseTitle(current)}</h2>
              {current.confirmedAction.trim() ? (
                <p className="text-sm text-muted">
                  <span className="font-semibold text-ink">Original disassembly action: </span>
                  {current.confirmedAction}
                </p>
              ) : null}
              {current.operatorNotes.trim() ? (
                <p className="rounded-xl bg-card px-3 py-2 text-sm whitespace-pre-line text-ink">
                  <span className="font-semibold">Operator notes: </span>
                  {current.operatorNotes}
                </p>
              ) : null}

              {/* Parts retrieval banner */}
              {currentParts.length > 0 ? (
                <div className="flex items-start gap-2.5 rounded-xl border-2 border-accent/40 bg-accent/10 px-3.5 py-3">
                  <PackageCheck size={20} className="mt-0.5 shrink-0 text-accent" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold tracking-wide text-accent-dark uppercase">Parts retrieval</p>
                    <ul className="mt-1 space-y-0.5 text-base font-bold text-ink">
                      {currentParts.map((part) => (
                        <li key={part.id}>
                          Retrieve: {part.quantity !== null ? `${part.quantity}x ` : ''}
                          {part.label} from Tray Cell {part.trayCellCode}
                          {part.reconciledInReassembly ? (
                            <span className="ml-2 inline-flex align-middle badge bg-success-soft text-success">
                              <CheckCircle2 size={13} /> taken
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              ) : (
                <p className="rounded-xl bg-card px-3 py-2 text-sm text-muted">
                  No tray parts are linked to this step. Use the disassembly evidence below.
                </p>
              )}

              {/* Visual targets */}
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
                <div>
                  <p className="mb-1.5 text-xs font-bold tracking-wide text-muted uppercase">Target state — restore this</p>
                  <EvidenceImage
                    assetId={current.beforeAssetId}
                    alt="Target completion state"
                    label="Target (before disassembly)"
                    className="aspect-video rounded-xl border-2 border-success/50"
                  />
                  <p className="mt-1 text-xs text-muted">
                    This is the state of the object just before the original disassembly step {current.sequence}.
                  </p>
                </div>
                <div>
                  <p className="mb-1.5 text-xs font-bold tracking-wide text-muted uppercase">State after removal</p>
                  <EvidenceImage
                    assetId={current.afterAssetId}
                    alt="State after the disassembly step"
                    label="After disassembly"
                    className="aspect-video rounded-xl border border-line"
                  />
                  {current.closeupAssetIds.length > 0 ? (
                    <div className="mt-2 flex gap-1.5">
                      {current.closeupAssetIds.slice(0, 3).map((id) => (
                        <EvidenceImage key={id} assetId={id} alt="Close-up reference" className="h-14 w-14 rounded-lg border border-line" />
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>

              {/* Flag issue / note */}
              {noteOpen ? (
                <div className="rounded-xl border border-line bg-card p-3">
                  <label className="field-label" htmlFor="reassembly-note">
                    Flag issue / reassembly note
                  </label>
                  <textarea
                    id="reassembly-note"
                    className="field-input min-h-20"
                    value={noteDraft}
                    onChange={(event) => setNoteDraft(event.target.value)}
                    placeholder="e.g. Left snap clip cracked; ribbon cable needed a 45° tilt to seat."
                    rows={2}
                    maxLength={500}
                  />
                  <div className="mt-2 flex justify-end gap-2">
                    <button type="button" className="btn-secondary min-h-10 px-3 text-sm" onClick={() => setNoteOpen(false)}>
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="btn-primary min-h-10 px-3 text-sm"
                      onClick={() => void handleSaveNote()}
                      disabled={savingNote || !noteDraft.trim()}
                    >
                      {savingNote ? <Loader2 size={15} className="animate-spin" /> : <MessageSquarePlus size={15} />}
                      Save note
                    </button>
                  </div>
                </div>
              ) : null}
            </div>

            {/* Operator action dock */}
            <div className="flex flex-col-reverse gap-2 border-t border-line bg-card px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <button
                type="button"
                className="btn-secondary min-h-12"
                onClick={() => void handleBack()}
                disabled={busy || safeIndex === 0}
              >
                <ArrowLeft size={17} /> Previous Step
              </button>
              <button
                type="button"
                className="btn-ghost min-h-12 sm:mx-auto"
                onClick={() => setNoteOpen((v) => !v)}
              >
                <Flag size={16} /> Flag Issue / Add Reassembly Note
              </button>
              <button type="button" className="btn-primary min-h-12" onClick={() => void handleCompleteStep()} disabled={busy}>
                {busy ? <Loader2 size={17} className="animate-spin" /> : null}
                {safeIndex >= total - 1 ? 'Mark Complete & Audit Parts' : 'Mark Complete & Proceed'}
                <ArrowRight size={17} />
              </button>
            </div>
          </section>

          <p className="mt-3 flex items-center gap-1.5 text-xs text-muted">
            <ChevronLeft size={14} /> The sequence is inverted: the last confirmed disassembly step is the first
            reassembly step.
          </p>
        </>
      ) : null}
    </div>
  );
}
