import { CheckCircle2, ChevronRight, PencilLine, Save, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { deletePart, updatePart } from '../../db/repositories';
import type { PartRecord, PartType, Step, TrayGridConfig } from '../../types/models';
import { trayCellCodes } from '../../utils/mathUtils';
import { PART_TYPES, PART_TYPE_LABELS, stepTitle } from '../common/stepMeta';

interface PartDetailDrawerProps {
  cellCode: string;
  parts: PartRecord[];
  steps: Step[];
  trayConfig: TrayGridConfig;
  onClose: () => void;
  onOpenStep: (stepId: string) => void;
  onChanged: () => void | Promise<void>;
}

interface PartRowProps {
  part: PartRecord;
  steps: Step[];
  trayConfig: TrayGridConfig;
  onOpenStep: (stepId: string) => void;
  onChanged: () => void | Promise<void>;
}

function PartRow({ part, steps, trayConfig, onOpenStep, onChanged }: PartRowProps) {
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(part.label);
  const [quantity, setQuantity] = useState(part.quantity !== null ? String(part.quantity) : '');
  const [cell, setCell] = useState(part.trayCellCode);
  const [partType, setPartType] = useState<PartType>(part.partType);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sourceStep = steps.find((s) => s.id === part.sourceStepId);
  const cells = trayCellCodes(trayConfig.rows, trayConfig.cols);

  useEffect(() => {
    if (!editing) {
      setLabel(part.label);
      setQuantity(part.quantity !== null ? String(part.quantity) : '');
      setCell(part.trayCellCode);
      setPartType(part.partType);
    }
  }, [part, editing]);

  const save = async (): Promise<void> => {
    if (!label.trim()) {
      setError('Label cannot be empty.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const qtyNum = Number.parseInt(quantity, 10);
      await updatePart(part.id, {
        label: label.trim(),
        quantity: Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : null,
        trayCellCode: cell,
        partType,
        verificationState: 'user_confirmed',
      });
      setEditing(false);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the part.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (): Promise<void> => {
    setBusy(true);
    try {
      await deletePart(part.id);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the part.');
      setBusy(false);
    }
  };

  return (
    <li className="rounded-xl border border-line bg-white p-3">
      {editing ? (
        <div className="space-y-2">
          <input
            className="field-input min-h-11 px-3 py-2 text-sm"
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            aria-label="Part label"
            maxLength={60}
          />
          <div className="grid grid-cols-3 gap-2">
            <input
              type="number"
              min={1}
              className="field-input min-h-11 px-3 py-2 text-sm"
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
              aria-label="Quantity"
              inputMode="numeric"
            />
            <select
              className="field-input min-h-11 px-2 py-2 text-sm"
              value={cell}
              onChange={(event) => setCell(event.target.value)}
              aria-label="Tray cell"
            >
              {cells.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
            <select
              className="field-input min-h-11 px-2 py-2 text-sm"
              value={partType}
              onChange={(event) => setPartType(event.target.value as PartType)}
              aria-label="Part type"
            >
              {PART_TYPES.map((type) => (
                <option key={type} value={type}>
                  {PART_TYPE_LABELS[type]}
                </option>
              ))}
            </select>
          </div>
          {error ? <p className="text-xs font-medium text-danger">{error}</p> : null}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-ghost min-h-10 px-3 text-xs" onClick={() => setEditing(false)} disabled={busy}>
              Cancel
            </button>
            <button type="button" className="btn-primary min-h-10 px-3 text-xs" onClick={() => void save()} disabled={busy}>
              <Save size={14} /> Save
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-bold text-ink">
                {part.quantity !== null ? `${part.quantity}x ` : ''}
                {part.label}
              </p>
              <p className="mt-0.5 text-xs text-muted">
                {PART_TYPE_LABELS[part.partType]} · cell {part.trayCellCode} ·{' '}
                {part.verificationState === 'user_confirmed' ? 'Operator confirmed' : 'AI suggested'}
              </p>
            </div>
            <div className="flex shrink-0 gap-1">
              <button
                type="button"
                className="btn-ghost min-h-9 min-w-9 rounded-lg px-2 py-1.5"
                onClick={() => setEditing(true)}
                aria-label={`Edit ${part.label}`}
                disabled={busy}
              >
                <PencilLine size={15} />
              </button>
              <button
                type="button"
                className="btn-ghost min-h-9 min-w-9 rounded-lg px-2 py-1.5 text-danger"
                onClick={() => void remove()}
                aria-label={`Delete ${part.label}`}
                disabled={busy}
              >
                <Trash2 size={15} />
              </button>
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            {sourceStep ? (
              <button
                type="button"
                className="inline-flex min-h-9 items-center gap-1 rounded-lg bg-card px-2.5 py-1 text-xs font-semibold text-ink hover:bg-line"
                onClick={() => onOpenStep(sourceStep.id)}
              >
                From step {sourceStep.sequence}: {stepTitle(sourceStep)}
                <ChevronRight size={14} />
              </button>
            ) : (
              <span className="text-xs text-muted">Origin step not found</span>
            )}
            {part.reconciledInReassembly ? (
              <span className="badge bg-success-soft text-success">
                <CheckCircle2 size={13} /> Reconciled
              </span>
            ) : null}
          </div>
        </>
      )}
    </li>
  );
}

export function PartDetailDrawer({ cellCode, parts, steps, trayConfig, onClose, onOpenStep, onChanged }: PartDetailDrawerProps) {
  const cellParts = parts.filter((p) => p.trayCellCode === cellCode);

  return (
    <div
      className="fixed inset-x-0 bottom-0 z-40 max-h-[82vh] overflow-y-auto rounded-t-3xl border border-line bg-white p-4 shadow-2xl sm:inset-y-0 sm:right-0 sm:left-auto sm:w-[420px] sm:max-h-none sm:rounded-none sm:rounded-l-3xl sm:p-5"
      role="dialog"
      aria-label={`Tray cell ${cellCode} details`}
    >
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-bold tracking-[0.16em] text-accent uppercase">Tray cell</p>
          <h2 className="text-xl font-extrabold text-ink">{cellCode}</h2>
          <p className="text-xs text-muted">
            {cellParts.length === 0
              ? 'No parts mapped to this cell.'
              : `${cellParts.length} part group${cellParts.length === 1 ? '' : 's'} stored here.`}
          </p>
        </div>
        <button type="button" className="btn-ghost min-h-10 min-w-10 rounded-lg px-2 py-2" onClick={onClose} aria-label="Close cell details">
          <X size={20} />
        </button>
      </div>

      {cellParts.length === 0 ? (
        <p className="rounded-xl bg-card px-3 py-3 text-sm text-muted">
          An empty cell means no removed hardware is stored here. To map parts to this cell, edit a step in the timeline
          or assign a cell when you confirm a candidate step.
        </p>
      ) : (
        <ul className="space-y-2">
          {cellParts.map((part) => (
            <PartRow
              key={part.id}
              part={part}
              steps={steps}
              trayConfig={trayConfig}
              onOpenStep={onOpenStep}
              onChanged={onChanged}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
