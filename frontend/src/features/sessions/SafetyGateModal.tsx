import { AlertTriangle, Check, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import {
  DISCLAIMER_TEXT,
  PROHIBITED_SCOPE_ITEMS,
  SAFETY_CHECKLIST_ITEMS,
  type SafetyChecklist,
} from '../../types/models';
import { Modal } from '../common/Modal';

interface SafetyGateModalProps {
  objectLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
  confirmLabel?: string;
}

const EMPTY_CHECKLIST: SafetyChecklist = {
  disconnectedFromMains: false,
  noDamagedLiIonCells: false,
  workstationClear: false,
  notProhibitedScope: false,
};

export function SafetyGateModal({ objectLabel, onCancel, onConfirm, confirmLabel = 'Confirm safety gate & start' }: SafetyGateModalProps) {
  const [checks, setChecks] = useState<SafetyChecklist>(EMPTY_CHECKLIST);
  const allChecked = SAFETY_CHECKLIST_ITEMS.every((item) => checks[item.key]);

  return (
    <Modal
      title="Safety gate"
      subtitle={`Before capture begins for: ${objectLabel || 'this assembly'}`}
      onClose={onCancel}
      size="lg"
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className="btn-secondary" onClick={onCancel}>
            Back
          </button>
          <button type="button" className="btn-primary" disabled={!allChecked} onClick={onConfirm}>
            <Check size={18} />
            {confirmLabel}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <section className="rounded-xl border border-danger/30 bg-danger-soft/60 p-3.5">
          <div className="flex items-center gap-2 text-sm font-bold text-danger">
            <ShieldAlert size={18} />
            Prohibited scope — do not dismantle
          </div>
          <p className="mt-1 text-sm text-ink">
            Ulto is built only for low-risk, mechanically serviceable devices. Stop now if the object is any of the
            following:
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink">
            {PROHIBITED_SCOPE_ITEMS.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>

        <section>
          <h3 className="field-label">Safety acknowledgement checklist</h3>
          <div className="space-y-2">
            {SAFETY_CHECKLIST_ITEMS.map((item) => (
              <label
                key={item.key}
                className={`flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm transition-colors ${
                  checks[item.key] ? 'border-success bg-success-soft/60 text-ink' : 'border-line bg-white text-ink hover:bg-card'
                }`}
              >
                <input
                  type="checkbox"
                  className="mt-0.5 h-5 w-5 shrink-0 accent-[#16A34A]"
                  checked={checks[item.key]}
                  onChange={(event) => setChecks((prev) => ({ ...prev, [item.key]: event.target.checked }))}
                />
                <span>{item.label}</span>
              </label>
            ))}
          </div>
        </section>

        <section className="rounded-xl border border-warning/60 bg-warning-soft/60 p-3.5">
          <div className="flex items-center gap-2 text-sm font-bold text-ink">
            <AlertTriangle size={17} className="text-warning" />
            Mandatory disclaimer
          </div>
          <p className="mt-1.5 text-sm leading-relaxed text-ink">{DISCLAIMER_TEXT}</p>
        </section>

        <p className="text-xs text-muted">
          If a hazardous condition appears at any time during work, use the red “Halt — Hazardous Condition Encountered”
          button. Ulto will stop timers and keep your evidence safe.
        </p>
      </div>
    </Modal>
  );
}
