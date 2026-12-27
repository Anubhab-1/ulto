import { ChevronRight, ListChecks, Loader2, MapPin, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { getSession, listParts, listSteps } from '../../db/repositories';
import type { PartRecord, Session, Step } from '../../types/models';
import type { ViewName } from '../../app/routes';
import { setCrossRef, useCrossRef } from '../common/crossRef';
import { EvidenceImage } from '../common/EvidenceImage';
import { stepStatusBadge, stepTitle, TONE_CLASS } from '../common/stepMeta';
import { PartDetailDrawer } from './PartDetailDrawer';
import { TrayGridVisualizer } from './TrayGridVisualizer';

interface PartsLedgerViewProps {
  sessionId: string;
  onNavigate: (view: ViewName) => void;
}

export function PartsLedgerView({ sessionId, onNavigate }: PartsLedgerViewProps) {
  const [session, setSession] = useState<Session | null>(null);
  const [steps, setSteps] = useState<Step[]>([]);
  const [parts, setParts] = useState<PartRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedCell, setSelectedCell] = useState<string | null>(null);
  const crossRef = useCrossRef();

  const load = useCallback(async () => {
    const [loadedSession, loadedSteps, loadedParts] = await Promise.all([
      getSession(sessionId),
      listSteps(sessionId, true),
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

  // When a timeline step was selected, illuminate its tray cell.
  useEffect(() => {
    if (!crossRef.stepId) return;
    const stepParts = parts.filter((p) => p.sourceStepId === crossRef.stepId);
    const first = stepParts[0];
    if (first) setSelectedCell(first.trayCellCode);
    else if (crossRef.cellCode) setSelectedCell(crossRef.cellCode);
  }, [crossRef.stepId, crossRef.cellCode, parts]);

  const handleSelectCell = (code: string): void => {
    setSelectedCell(code);
    const firstPart = parts.find((p) => p.trayCellCode === code);
    setCrossRef({ cellCode: code, stepId: firstPart?.sourceStepId ?? null });
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 px-4 py-24 text-sm text-muted">
        <Loader2 size={18} className="animate-spin" /> Loading parts ledger…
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

  const activeSteps = steps.filter((s) => s.state !== 'merged' && s.state !== 'rejected');
  const linkedStep = crossRef.stepId ? activeSteps.find((s) => s.id === crossRef.stepId) ?? null : null;
  const linkedParts = linkedStep ? parts.filter((p) => p.sourceStepId === linkedStep.id) : [];
  const totalQuantity = parts.reduce((sum, p) => sum + (p.quantity ?? 1), 0);
  const mappedSteps = new Set(parts.map((p) => p.sourceStepId)).size;

  return (
    <div className={`mx-auto w-full max-w-5xl px-4 py-5 sm:px-6 ${selectedCell ? 'pb-24 sm:pb-6 sm:pr-[440px]' : ''}`}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-bold tracking-[0.18em] text-accent uppercase">Parts ledger</p>
          <h1 className="truncate text-xl font-extrabold tracking-tight text-ink sm:text-2xl">{session.title}</h1>
          <p className="mt-0.5 text-xs text-muted">
            {parts.length} part group{parts.length === 1 ? '' : 's'} · {totalQuantity} item{totalQuantity === 1 ? '' : 's'} in{' '}
            {session.trayGridConfig.rows}×{session.trayGridConfig.cols} tray · {mappedSteps} step{mappedSteps === 1 ? '' : 's'} mapped
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary min-h-11 px-3 text-sm" onClick={() => onNavigate('timeline')}>
            <ListChecks size={16} /> Timeline
          </button>
          <button type="button" className="btn-primary min-h-11 px-3 text-sm" onClick={() => onNavigate('reassembly')}>
            <ChevronRight size={16} /> Reverse reassembly
          </button>
        </div>
      </div>

      <section className="card p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="section-title">Physical organizer tray</h2>
          <span className="flex items-center gap-1 text-xs font-semibold text-muted">
            <MapPin size={14} /> Tap a cell to inspect its parts
          </span>
        </div>
        <TrayGridVisualizer
          config={session.trayGridConfig}
          parts={parts}
          selectedCell={selectedCell}
          highlightCell={crossRef.cellCode}
          onSelectCell={handleSelectCell}
        />
      </section>

      {/* Cross-referenced origin step evidence */}
      <section className="card mt-4 p-4 sm:p-5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="section-title">Linked evidence</h2>
          {linkedStep ? (
            <button
              type="button"
              className="btn-secondary min-h-10 px-3 text-xs"
              onClick={() => onNavigate('timeline')}
            >
              Open in timeline <ChevronRight size={14} />
            </button>
          ) : null}
        </div>

        {linkedStep ? (
          <div className="grid gap-3 sm:grid-cols-[220px_minmax(0,1fr)]">
            <div className="grid grid-cols-2 gap-1.5">
              <EvidenceImage assetId={linkedStep.beforeAssetId} alt="Before" label="Before" className="aspect-[4/3] rounded-lg border border-line" />
              <EvidenceImage assetId={linkedStep.afterAssetId} alt="After" label="After" className="aspect-[4/3] rounded-lg border border-line" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ink text-xs font-extrabold text-white">
                  {linkedStep.sequence}
                </span>
                {(() => {
                  const badge = stepStatusBadge(linkedStep);
                  return <span className={`badge ${TONE_CLASS[badge.tone]}`}>{badge.label}</span>;
                })()}
              </div>
              <h3 className="mt-2 text-base font-bold text-ink">{stepTitle(linkedStep)}</h3>
              {linkedStep.operatorNotes ? <p className="mt-1 text-sm text-muted">{linkedStep.operatorNotes}</p> : null}
              <p className="mt-2 text-sm text-ink">
                {linkedParts.length > 0
                  ? linkedParts
                      .map((p) => `${p.quantity !== null ? `${p.quantity}x ` : ''}${p.label} stored in cell ${p.trayCellCode}`)
                      .join(' · ')
                  : `No parts mapped for this step (selected cell: ${crossRef.cellCode ?? '—'}).`}
              </p>
            </div>
          </div>
        ) : (
          <p className="flex items-start gap-2 rounded-xl bg-card px-3 py-3 text-sm text-muted">
            <RotateCcw size={16} className="mt-0.5 shrink-0" />
            Select a tray cell above to highlight the disassembly step where its parts were removed. When you tap a step
            in the timeline, its tray cell lights up here.
          </p>
        )}
      </section>

      {selectedCell ? (
        <PartDetailDrawer
          cellCode={selectedCell}
          parts={parts}
          steps={steps}
          trayConfig={session.trayGridConfig}
          onClose={() => setSelectedCell(null)}
          onOpenStep={(stepId) => {
            setCrossRef({ stepId });
            onNavigate('timeline');
          }}
          onChanged={load}
        />
      ) : null}
    </div>
  );
}
