import { CheckCircle2, CloudOff, HardDrive, RefreshCw, RotateCcw, Save, Server, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import {
  loadCaptureSettings,
  resetCaptureSettings,
  sanitizeCaptureSettings,
  saveCaptureSettings,
} from '../../capture/captureSettings';
import { requestPersistentStorage } from '../../db/repositories';
import { checkBackendHealth, type BackendHealth } from '../../services/apiClient';
import { DISCLAIMER_TEXT, PROHIBITED_SCOPE_ITEMS, type CaptureSettings } from '../../types/models';
import { formatBytes } from '../../utils/mathUtils';
import { Modal } from '../common/Modal';
import type { StorageUsage } from '../common/useStorageEstimate';

interface SettingsPanelProps {
  storage: StorageUsage;
  onClose: () => void;
}

interface NumberFieldProps {
  id: string;
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  onChange: (value: number) => void;
}

function NumberField({ id, label, hint, value, min, max, step, unit, onChange }: NumberFieldProps) {
  return (
    <div className="rounded-xl border border-line bg-white p-3">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-sm font-semibold text-ink">
          {label}
        </label>
        <div className="flex items-center gap-1.5">
          <input
            id={id}
            type="number"
            className="field-input mono min-h-10 w-24 px-2 py-1.5 text-right text-sm"
            value={value}
            min={min}
            max={max}
            step={step}
            onChange={(event) => {
              const parsed = Number.parseFloat(event.target.value);
              if (Number.isFinite(parsed)) onChange(Math.min(max, Math.max(min, parsed)));
            }}
          />
          <span className="w-8 text-xs text-muted">{unit}</span>
        </div>
      </div>
      <input
        type="range"
        className="mt-2 w-full accent-[#EB6534]"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={`${label} slider`}
        onChange={(event) => onChange(Number.parseFloat(event.target.value))}
      />
      <p className="mt-1 text-xs text-muted">{hint}</p>
    </div>
  );
}

export function SettingsPanel({ storage, onClose }: SettingsPanelProps) {
  const [settings, setSettings] = useState<CaptureSettings>(() => loadCaptureSettings());
  const [saved, setSaved] = useState(false);
  const [backend, setBackend] = useState<BackendHealth | null | 'checking'>(null);
  const [persistMessage, setPersistMessage] = useState<string | null>(null);

  const patch = (next: Partial<CaptureSettings>): void => {
    setSettings((prev) => sanitizeCaptureSettings({ ...prev, ...next }));
    setSaved(false);
  };

  const handleSave = (): void => {
    saveCaptureSettings(settings);
    setSaved(true);
  };

  const handleReset = (): void => {
    const next = resetCaptureSettings();
    setSettings(next);
    setSaved(true);
  };

  const handleCheckBackend = async (): Promise<void> => {
    setBackend('checking');
    const health = await checkBackendHealth();
    setBackend(health);
  };

  const handlePersist = async (): Promise<void> => {
    const ok = await requestPersistentStorage();
    setPersistMessage(
      ok
        ? 'Persistent storage granted. The browser will not evict Ulto data automatically.'
        : 'Persistent storage was not granted. Export .zip archives to keep backups.',
    );
    storage.refresh();
  };

  return (
    <Modal title="Settings & safety" subtitle="Thresholds, storage, backend status and the mandatory disclaimer." onClose={onClose} size="lg">
      <div className="space-y-5">
        {/* Storage */}
        <section className="rounded-xl border border-line p-4">
          <h3 className="flex items-center gap-2 text-sm font-bold text-ink">
            <HardDrive size={17} className="text-muted" /> Local storage
          </h3>
          <p className="mono mt-2 text-sm text-ink">
            {storage.quota > 0
              ? `${Math.round(storage.percent)}% of ${formatBytes(storage.quota)} used (${formatBytes(storage.usage)} stored)`
              : 'Storage estimate is not available in this browser.'}
          </p>
          <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-card">
            <div
              className={`h-full rounded-full ${storage.warning ? 'bg-danger' : storage.percent > 50 ? 'bg-warning' : 'bg-success'}`}
              style={{ width: `${Math.min(100, Math.max(1, storage.percent))}%` }}
            />
          </div>
          {storage.warning ? (
            <p className="mt-2 text-xs font-semibold text-danger">
              Storage is above 75%. Export and delete old sessions before the next teardown.
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="button" className="btn-secondary min-h-10 px-3 text-sm" onClick={() => void handlePersist()}>
              Request persistent storage
            </button>
            <button type="button" className="btn-ghost min-h-10 px-3 text-sm" onClick={() => storage.refresh()}>
              <RefreshCw size={14} /> Refresh estimate
            </button>
          </div>
          {persistMessage ? <p className="mt-2 text-xs text-muted">{persistMessage}</p> : null}
        </section>

        {/* Backend */}
        <section className="rounded-xl border border-line p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-bold text-ink">
              <Server size={17} className="text-muted" /> AI analysis backend
            </h3>
            <button type="button" className="btn-secondary min-h-10 px-3 text-sm" onClick={() => void handleCheckBackend()}>
              <RefreshCw size={14} /> Check backend
            </button>
          </div>
          {backend === 'checking' ? (
            <p className="mt-2 text-sm text-muted">Checking…</p>
          ) : backend === null ? (
            <p className="mt-2 text-sm text-muted">
              AI suggestions are optional. Capture, tray mapping, reassembly and reports work fully offline. Gemini API
              keys live only on the backend proxy.
            </p>
          ) : backend ? (
            <p className="mt-2 flex items-center gap-2 text-sm text-success">
              <CheckCircle2 size={16} /> Backend online · {backend.use_mock_ai ? 'mock AI mode' : `live model ${backend.model}`}
              {!backend.use_mock_ai && !backend.gemini_configured ? ' (key missing — requests will fail)' : ''}
            </p>
          ) : (
            <p className="mt-2 flex items-center gap-2 text-sm text-muted">
              <CloudOff size={16} /> Backend not reachable. Candidates stay manual and unconfirmed.
            </p>
          )}
        </section>

        {/* Capture tuning */}
        <section>
          <h3 className="section-title mb-2">Capture engine thresholds</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <NumberField
              id="set-motion"
              label="Motion threshold"
              hint="Activity above this starts ACTIVITY and suppresses capture."
              value={settings.motionThreshold}
              min={4}
              max={80}
              step={1}
              unit="Δ"
              onChange={(v) => patch({ motionThreshold: v })}
            />
            <NumberField
              id="set-settling"
              label="Settling time"
              hint="Continuous stillness required before the stability check."
              value={settings.settlingMs}
              min={300}
              max={6000}
              step={100}
              unit="ms"
              onChange={(v) => patch({ settlingMs: v })}
            />
            <NumberField
              id="set-change"
              label="Change threshold"
              hint="ROI change vs baseline needed to raise a candidate."
              value={settings.changeThreshold}
              min={2}
              max={80}
              step={1}
              unit="Δ"
              onChange={(v) => patch({ changeThreshold: v })}
            />
            <NumberField
              id="set-lighting"
              label="Lighting reject threshold"
              hint="Ambient brightness shifts above this are rejected as lighting events."
              value={settings.lightingRejectThreshold}
              min={5}
              max={120}
              step={1}
              unit="Δ"
              onChange={(v) => patch({ lightingRejectThreshold: v })}
            />
          </div>
          <label className="mt-3 flex min-h-12 cursor-pointer items-start gap-2.5 rounded-xl border border-line bg-white p-3 text-sm text-ink">
            <input
              type="checkbox"
              className="mt-0.5 h-5 w-5 accent-[#16A34A]"
              checked={settings.enableHandLandmarker}
              onChange={(event) => patch({ enableHandLandmarker: event.target.checked })}
            />
            <span>
              <span className="font-semibold">Optional hand presence signal (MediaPipe, max 5 FPS)</span>
              <span className="block text-xs text-muted">
                Supplementary trigger only. Loads a model from the network on demand; capture works without it.
              </span>
            </span>
          </label>
          <label className="mt-2 flex min-h-12 cursor-pointer items-start gap-2.5 rounded-xl border border-line bg-white p-3 text-sm text-ink">
            <input
              type="checkbox"
              className="mt-0.5 h-5 w-5 accent-[#16A34A]"
              checked={settings.enableVoiceTriggers}
              onChange={(event) => patch({ enableVoiceTriggers: event.target.checked })}
            />
            <span>
              <span className="font-semibold">Start voice commands automatically in Live Capture</span>
              <span className="block text-xs text-muted">Keywords: “capture”, “confirm”, “reject”. Needs microphone permission.</span>
            </span>
          </label>
          <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
            {saved ? (
              <span className="mr-auto flex items-center gap-1 text-xs font-semibold text-success">
                <CheckCircle2 size={14} /> Saved. Capture re-arms the baseline with the new thresholds.
              </span>
            ) : null}
            <button type="button" className="btn-secondary min-h-11" onClick={handleReset}>
              <RotateCcw size={15} /> Restore defaults
            </button>
            <button type="button" className="btn-primary min-h-11" onClick={handleSave}>
              <Save size={16} /> Save thresholds
            </button>
          </div>
        </section>

        {/* Prohibited scope */}
        <section className="rounded-xl border border-danger/30 bg-danger-soft/50 p-4">
          <h3 className="flex items-center gap-2 text-sm font-bold text-danger">
            <ShieldAlert size={17} /> Prohibited scope — hard stop
          </h3>
          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-ink">
            {PROHIBITED_SCOPE_ITEMS.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted">
            If you meet any of these conditions, tap “Halt — Hazardous Condition Encountered” in Live Capture.
          </p>
        </section>

        {/* Mandatory disclaimer */}
        <section className="rounded-xl border border-warning/60 bg-warning-soft/60 p-4">
          <h3 className="text-sm font-bold text-ink">Mandatory disclaimer</h3>
          <p className="mt-1 text-sm leading-relaxed text-ink">{DISCLAIMER_TEXT}</p>
        </section>
      </div>
    </Modal>
  );
}
