import { CheckCircle2, ClipboardCheck, Loader2, Shapes } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { listDependencies, listParts, listSteps, setPartReconciled, updateSession } from '../../db/repositories';
import type { ActionDependency, PartRecord, Session, Step, VerificationState } from '../../types/models';
import { trayCellCodes } from '../../utils/mathUtils';

interface ReconciliationSummaryProps {
  session: Session;
  parts: PartRecord[];
  steps: Step[];
  dependencies: ActionDependency[];
  onBackToReassembly: () => void;
  onComplete: () => Promise<void>;
}

/** Final audit: every tray cell must be verified empty before a session is closed. */
export function ReconciliationSummary({
  session,
  parts,
  steps,
  dependencies,
  onBackToReassembly,
  onComplete,
}: ReconciliationSummaryProps) {
  const cells = useMemo(
    () => trayCellCodes(session.trayGridConfig.rows, session.trayGridConfig.cols),
    [session.trayGridConfig],
  );
  const [verified, setVerified] = useState<Record<string, boolean>>({});
  const [busyPartId, setBusyPartId] = useState<string | null>(null);
  const [completing, setCompleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const partsByCell = useMemo(() => {
    const map = new Map<string, PartRecord[]>();
    for (const part of parts) {
      const list = map.get(part.trayCellCode) ?? [];
      list.push(part);
      map.set(part.trayCellCode, list);
    }
    return map;
  }, [parts]);

  useEffect(() => {
    // Pre-tick cells that never had parts mapped: nothing can be left there.
    setVerified((prev) => {
      const next = { ...prev };
      for (const code of cells) {
        if (!partsByCell.has(code) && next[code] === undefined) next[code] = true;
      }
      return next;
    });
  }, [cells, partsByCell]);

  const totalItems = parts.reduce((sum, p) => sum + (p.quantity ?? 1), 0);
  const reconciledItems = parts
    .filter((p) => p.reconciledInReassembly)
    .reduce((sum, p) => sum + (p.quantity ?? 1), 0);
  const allVerified = cells.every((code) => verified[code] === true);
  const confirmedSteps = steps.filter((s) => s.state === 'confirmed' || s.state === 'edited');
  const unreconciledParts = parts.filter((p) => !p.reconciledInReassembly);
  const hazardSteps = confirmedSteps.filter((s) => !s.isReversible || s.reassemblyWarning);
  const alignmentNotes = dependencies.filter((d) => d.dependencyType === 'alignment_critical' || d.dependencyType === 'non_reversible');

  const toggleCell = async (code: string, checked: boolean): Promise<void> => {
    setError(null);
    setVerified((prev) => ({ ...prev, [code]: checked }));
    const cellParts = partsByCell.get(code) ?? [];
    if (cellParts.length === 0) return;
    // Verifying a cell empty marks its reconciled parts as returned.
    for (const part of cellParts) {
      if (part.reconciledInReassembly === checked) continue;
      setBusyPartId(part.id);
      try {
        await setPartReconciled(part.id, checked);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not update part reconciliation.');
      } finally {
        setBusyPartId(null);
      }
    }
  };

  const complete = async (): Promise<void> => {
    if (!allVerified) return;
    setCompleting(true);
    setError(null);
    try {
      await onComplete();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not complete the session.');
    } finally {
      setCompleting(false);
    }
  };

  return (
    <div className="space-y-4">
      <section className="card p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent">
            <ClipboardCheck size={22} />
          </span>
          <div>
            <h2 className="text-lg font-extrabold text-ink">Final parts reconciliation</h2>
            <p className="mt-0.5 text-sm text-muted">
              Check every tray cell. Each cell must be completely empty. No fastener may stay inside the device and no
              part may be left in the tray.
            </p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl bg-card px-2 py-2.5">
            <p className="mono text-xl font-extrabold text-ink">
              {reconciledItems}/{totalItems}
            </p>
            <p className="text-[11px] font-semibold text-muted">items returned</p>
          </div>
          <div className="rounded-xl bg-card px-2 py-2.5">
            <p className="mono text-xl font-extrabold text-ink">
              {confirmedSteps.length - hazardSteps.length}/{confirmedSteps.length}
            </p>
            <p className="text-[11px] font-semibold text-muted">clean reverse steps</p>
          </div>
          <div className="rounded-xl bg-card px-2 py-2.5">
            <p className="mono text-xl font-extrabold text-ink">
              {Object.values(verified).filter(Boolean).length}/{cells.length}
            </p>
            <p className="text-[11px] font-semibold text-muted">cells verified empty</p>
          </div>
        </div>
      </section>

      {hazardSteps.length > 0 || alignmentNotes.length > 0 ? (
        <section className="rounded-2xl border border-warning/60 bg-warning-soft/70 p-4">
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-ink">
            <Shapes size={16} className="text-warning" /> Steps that need extra care
          </h3>
          <ul className="mt-2 space-y-1.5 text-sm text-ink">
            {hazardSteps.map((step) => (
              <li key={step.id}>
                <span className="font-semibold">Step {step.sequence}:</span> {step.reassemblyWarning || 'Marked non-reversible during teardown. Re-check adhesive, snap clips and alignment.'}
              </li>
            ))}
            {alignmentNotes.map((dep) => (
              <li key={dep.id}>
                <span className="font-semibold">Dependency ({dep.dependencyType.replace('_', ' ')}):</span> {dep.note}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="card p-4 sm:p-5">
        <h3 className="section-title mb-3">Tray cell checklist</h3>
        <ul className="grid gap-2 sm:grid-cols-2">
          {cells.map((code) => {
            const cellParts = partsByCell.get(code) ?? [];
            const checked = verified[code] === true;
            const busy = cellParts.some((p) => p.id === busyPartId);
            const allReconciled = cellParts.length > 0 && cellParts.every((p) => p.reconciledInReassembly);
            return (
              <li key={code}>
                <label
                  className={`flex min-h-14 cursor-pointer items-start gap-3 rounded-xl border-2 p-3 transition-colors ${
                    checked ? 'border-success bg-success-soft/60' : 'border-line bg-white hover:bg-card'
                  }`}
                >
                  <input
                    type="checkbox"
                    className="mt-0.5 h-5 w-5 shrink-0 accent-[#16A34A]"
                    checked={checked}
                    disabled={busy}
                    onChange={(event) => void toggleCell(code, event.target.checked)}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-sm font-extrabold text-ink">Cell {code}</span>
                      {cellParts.length === 0 ? (
                        <span className="badge bg-card text-muted">No parts recorded</span>
                      ) : allReconciled ? (
                        <span className="badge bg-success-soft text-success">
                          <CheckCircle2 size={13} /> Reconciled
                        </span>
                      ) : (
                        <span className="badge bg-warning-soft text-[#7a5a10]">Check tray</span>
                      )}
                    </span>
                    {cellParts.length === 0 ? (
                      <span className="mt-0.5 block text-xs text-muted">Verify the cell is empty.</span>
                    ) : (
                      <span className="mt-1 block space-y-0.5 text-xs text-ink">
                        {cellParts.map((part) => (
                          <span key={part.id} className="block">
                            {part.quantity !== null ? `${part.quantity}x ` : ''}
                            {part.label} —{' '}
                            {part.reconciledInReassembly ? 'returned to device / accounted for' : 'still in tray'}
                          </span>
                        ))}
                      </span>
                    )}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
        {unreconciledParts.length > 0 ? (
          <p className="mt-3 text-xs text-muted">
            {unreconciledParts.length} part group{unreconciledParts.length === 1 ? '' : 's'} not yet marked reconciled.
            Ticking the cell above confirms it is empty.
          </p>
        ) : null}
      </section>

      {error ? (
        <p className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-sm font-medium text-danger" role="alert">
          {error}
        </p>
      ) : null}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
        <button type="button" className="btn-secondary min-h-12" onClick={onBackToReassembly}>
          Back to reassembly steps
        </button>
        <button type="button" className="btn-primary min-h-12" onClick={() => void complete()} disabled={!allVerified || completing}>
          {completing ? <Loader2 size={17} className="animate-spin" /> : <CheckCircle2 size={17} />}
          {allVerified ? 'Mark session completed' : 'Verify every tray cell to finish'}
        </button>
      </div>
    </div>
  );
}

/** Persist the final verification and close the session as completed. */
export async function finalizeReassemblySession(sessionId: string, parts: PartRecord[]): Promise<void> {
  for (const part of parts) {
    if (!part.reconciledInReassembly) await setPartReconciled(part.id, true);
  }
  await updateSession(sessionId, { status: 'completed' });
}

/** Convenience loader used by the reassembly view wrapper. */
export async function loadReassemblyData(sessionId: string): Promise<{
  steps: Step[];
  parts: PartRecord[];
  dependencies: ActionDependency[];
  statusOf: (part: PartRecord) => VerificationState;
}> {
  const [steps, parts, dependencies] = await Promise.all([
    listSteps(sessionId),
    listParts(sessionId),
    listDependencies(sessionId),
  ]);
  return { steps, parts, dependencies, statusOf: (part: PartRecord) => part.verificationState };
}
