import { ArrowRight, FileVideo, Video } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { DEFAULT_ROI, OBJECT_CATEGORIES, type CaptureMode, type Session } from '../../types/models';
import { createSession } from '../../db/repositories';
import { Modal } from '../common/Modal';
import { SafetyGateModal } from './SafetyGateModal';

interface NewSessionModalProps {
  initialMode: CaptureMode;
  onClose: () => void;
  onCreated: (session: Session, videoFile: File | null) => void;
}

const ROWS_OPTIONS = [1, 2, 3];
const COLS_OPTIONS = [2, 3, 4, 5, 6];

export function NewSessionModal({ initialMode, onClose, onCreated }: NewSessionModalProps) {
  const [mode, setMode] = useState<CaptureMode>(initialMode);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<string>(OBJECT_CATEGORIES[0]);
  const [deviceModel, setDeviceModel] = useState('');
  const [operatorName, setOperatorName] = useState('');
  const [rows, setRows] = useState(2);
  const [cols, setCols] = useState(4);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showSafety, setShowSafety] = useState(false);
  const [creating, setCreating] = useState(false);

  const submitForm = (event: FormEvent): void => {
    event.preventDefault();
    setError(null);
    if (!title.trim()) {
      setError('Enter an object name, for example “Mechanical keyboard”.');
      return;
    }
    if (mode === 'video_upload' && !videoFile) {
      setError('Choose an MP4 or WebM video file.');
      return;
    }
    setShowSafety(true);
  };

  const confirmSafety = async (): Promise<void> => {
    setCreating(true);
    setError(null);
    try {
      const session = await createSession({
        title: title.trim(),
        objectCategory: category,
        ...(deviceModel.trim() ? { deviceModel: deviceModel.trim() } : {}),
        ...(operatorName.trim() ? { operatorName: operatorName.trim() } : {}),
        captureMode: mode,
        roiConfig: { ...DEFAULT_ROI },
        trayGridConfig: { rows, cols },
      });
      onCreated(session, mode === 'video_upload' ? videoFile : null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the session.');
      setCreating(false);
      setShowSafety(false);
    }
  };

  if (showSafety) {
    return (
      <SafetyGateModal
        objectLabel={title.trim()}
        onCancel={() => setShowSafety(false)}
        onConfirm={() => void confirmSafety()}
        confirmLabel={creating ? 'Creating session…' : mode === 'video_upload' ? 'Confirm & upload video' : 'Confirm & open capture'}
      />
    );
  }

  return (
    <Modal title="New teardown session" subtitle="Set the object, the tray layout and the capture mode." onClose={onClose} size="lg">
      <form className="space-y-5" onSubmit={submitForm}>
        <div className="grid grid-cols-2 gap-2" role="tablist" aria-label="Capture mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'live'}
            onClick={() => setMode('live')}
            className={`flex min-h-16 items-center gap-3 rounded-xl border-2 p-3 text-left transition-colors ${
              mode === 'live' ? 'border-accent bg-accent/5' : 'border-line bg-white hover:bg-card'
            }`}
          >
            <Video size={22} className={mode === 'live' ? 'text-accent' : 'text-muted'} />
            <span>
              <span className="block text-sm font-bold text-ink">Live capture</span>
              <span className="block text-xs text-muted">Edge camera + auto candidate</span>
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'video_upload'}
            onClick={() => setMode('video_upload')}
            className={`flex min-h-16 items-center gap-3 rounded-xl border-2 p-3 text-left transition-colors ${
              mode === 'video_upload' ? 'border-accent bg-accent/5' : 'border-line bg-white hover:bg-card'
            }`}
          >
            <FileVideo size={22} className={mode === 'video_upload' ? 'text-accent' : 'text-muted'} />
            <span>
              <span className="block text-sm font-bold text-ink">Upload video</span>
              <span className="block text-xs text-muted">Extract steps from MP4 / WebM</span>
            </span>
          </button>
        </div>

        <div>
          <label className="field-label" htmlFor="session-title">
            Object name <span className="text-danger">*</span>
          </label>
          <input
            id="session-title"
            className="field-input"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="e.g. Mechanical gaming keyboard"
            maxLength={80}
            autoFocus
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="field-label" htmlFor="session-category">
              Category
            </label>
            <select
              id="session-category"
              className="field-input"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
            >
              {OBJECT_CATEGORIES.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="field-label" htmlFor="session-model">
              Device model / serial <span className="font-normal text-muted">(optional)</span>
            </label>
            <input
              id="session-model"
              className="field-input"
              value={deviceModel}
              onChange={(event) => setDeviceModel(event.target.value)}
              placeholder="e.g. KB-87 rev B"
              maxLength={80}
            />
          </div>
        </div>

        <div>
          <label className="field-label" htmlFor="session-operator">
            Operator name <span className="font-normal text-muted">(optional)</span>
          </label>
          <input
            id="session-operator"
            className="field-input"
            value={operatorName}
            onChange={(event) => setOperatorName(event.target.value)}
            placeholder="Who is doing the teardown?"
            maxLength={60}
          />
        </div>

        {mode === 'video_upload' ? (
          <div>
            <label className="field-label" htmlFor="session-video">
              Teardown video <span className="text-danger">*</span>
            </label>
            <input
              id="session-video"
              type="file"
              accept="video/mp4,video/webm"
              className="block w-full rounded-xl border border-dashed border-line bg-card p-3 text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-ink file:px-3 file:py-2 file:text-sm file:font-semibold file:text-white"
              onChange={(event) => setVideoFile(event.target.files?.[0] ?? null)}
            />
            <p className="mt-1.5 text-xs text-muted">
              Record with the phone camera app. Keep the camera fixed. The backend samples the video at 2 FPS and returns
              candidate step pairs for review.
            </p>
          </div>
        ) : null}

        <div>
          <span className="field-label">Tray grid</span>
          <p className="mb-2 text-xs text-muted">Rows are letters (A, B, …), columns are numbers. Default is 2 x 4 = A1–B4.</p>
          <div className="flex flex-wrap items-end gap-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-muted" htmlFor="tray-rows">
                Rows
              </label>
              <select id="tray-rows" className="field-input w-24" value={rows} onChange={(e) => setRows(Number(e.target.value))}>
                {ROWS_OPTIONS.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-muted" htmlFor="tray-cols">
                Columns
              </label>
              <select id="tray-cols" className="field-input w-24" value={cols} onChange={(e) => setCols(Number(e.target.value))}>
                {COLS_OPTIONS.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </div>
            <div className="min-h-12 flex-1 rounded-xl bg-card px-3 py-3 text-sm text-muted">
              Cells: {Array.from({ length: rows }, (_, r) => String.fromCharCode(65 + r)).join(', ')} x 1–{cols}
            </div>
          </div>
        </div>

        {error ? (
          <p className="rounded-xl bg-danger-soft px-3 py-2 text-sm font-medium text-danger" role="alert">
            {error}
          </p>
        ) : null}

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary">
            Continue to safety gate
            <ArrowRight size={18} />
          </button>
        </div>
      </form>
    </Modal>
  );
}
