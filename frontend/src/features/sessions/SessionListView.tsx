import {
  AlertTriangle,
  Camera,
  Download,
  FileUp,
  HardDrive,
  Loader2,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  deleteSession,
  getSession,
  listSessionSummaries,
  type SessionSummary,
} from '../../db/repositories';
import { exportSessionZip, importSessionZip } from '../../db/exportBundle';
import type { CaptureMode, SessionStatus } from '../../types/models';
import { downloadBlob } from '../../utils/blobUtils';
import { formatBytes, formatDateTime } from '../../utils/mathUtils';
import { Modal } from '../common/Modal';
import { useStorageEstimate } from '../common/useStorageEstimate';
import type { ViewName } from '../../app/routes';
import { NewSessionModal } from './NewSessionModal';
import { hydrateVideoSession } from './videoHydration';

interface SessionListViewProps {
  onOpenSession: (id: string, view: ViewName) => void;
}

const STATUS_LABEL: Record<SessionStatus, string> = {
  setup: 'Setup',
  capturing: 'Capturing',
  reviewing: 'Review',
  reassembling: 'Reassembling',
  completed: 'Completed',
};

const STATUS_CLASS: Record<SessionStatus, string> = {
  setup: 'bg-card text-muted border border-line',
  capturing: 'bg-accent/10 text-accent-dark',
  reviewing: 'bg-warning-soft text-[#7a5a10]',
  reassembling: 'bg-warning-soft text-[#7a5a10]',
  completed: 'bg-success-soft text-success',
};

interface UploadState {
  title: string;
  message: string;
  error: string | null;
  busy: boolean;
}

export function SessionListView({ onOpenSession }: SessionListViewProps) {
  const [summaries, setSummaries] = useState<SessionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [creationMode, setCreationMode] = useState<CaptureMode | null>(null);
  const [upload, setUpload] = useState<UploadState | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const importInputRef = useRef<HTMLInputElement>(null);
  const storage = useStorageEstimate(refreshTick);

  const refresh = useCallback(async () => {
    const list = await listSessionSummaries();
    setSummaries(list);
    setLoading(false);
    setRefreshTick((t) => t + 1);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleCreated = async (sessionId: string, videoFile: File | null, title: string): Promise<void> => {
    setCreationMode(null);
    if (!videoFile) {
      onOpenSession(sessionId, 'capture');
      return;
    }
    setUpload({ title, message: 'Uploading video and extracting keyframes at 2 FPS…', error: null, busy: true });
    try {
      const session = await getSession(sessionId);
      if (!session) throw new Error('Session was not stored.');
      let lastMessage = '';
      const result = await hydrateVideoSession(session, videoFile, (message) => {
        lastMessage = message;
        setUpload((prev) => (prev ? { ...prev, message } : prev));
      });
      setUpload(null);
      await refresh();
      setNotice({
        tone: 'success',
        text:
          result.stepCount > 0
            ? `Extracted ${result.stepCount} candidate step${result.stepCount === 1 ? '' : 's'} (${result.analysedCount} with AI suggestions). Review them in the timeline.`
            : lastMessage || result.message || 'No stable structural changes were found in this video.',
      });
      onOpenSession(sessionId, 'timeline');
    } catch (err) {
      setUpload({
        title,
        message: '',
        error: err instanceof Error ? err.message : 'Video processing failed.',
        busy: false,
      });
      await refresh();
    }
  };

  const handleImport = async (file: File): Promise<void> => {
    setNotice(null);
    try {
      const imported = await importSessionZip(file);
      await refresh();
      setNotice({
        tone: 'success',
        text: `Restored “${imported.session.title}” with ${imported.stepCount} steps and ${imported.assetCount} images.`,
      });
      onOpenSession(imported.sessionId, 'timeline');
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Import failed.' });
    }
  };

  const handleExport = async (id: string, title: string): Promise<void> => {
    try {
      const exported = await exportSessionZip(id);
      downloadBlob(exported.blob, exported.filename);
      setNotice({ tone: 'success', text: `Exported “${title}” as ${exported.filename}.` });
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Export failed.' });
    }
  };

  const handleDelete = async (id: string, title: string): Promise<void> => {
    try {
      await deleteSession(id);
      setDeletingId(null);
      await refresh();
      setNotice({ tone: 'success', text: `Deleted “${title}” and all of its stored images.` });
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Delete failed.' });
    }
  };

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6">
      <section className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-bold tracking-[0.18em] text-accent uppercase">Repair memory</p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">
            Take it apart without losing the path back.
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-muted">
            Capture before/after evidence, map every removed part to a tray cell, and hand over a verified reverse
            reassembly guide. Everything stays on this device.
          </p>
        </div>
      </section>

      <section className="mb-5 flex flex-wrap gap-2">
        <button type="button" className="btn-primary min-h-13" onClick={() => setCreationMode('live')}>
          <Plus size={19} />
          New Teardown Session
        </button>
        <button type="button" className="btn-secondary min-h-13" onClick={() => setCreationMode('video_upload')}>
          <FileUp size={18} />
          Upload Video Teardown
        </button>
        <button type="button" className="btn-ghost min-h-13" onClick={() => importInputRef.current?.click()}>
          <Upload size={18} />
          Import Session Archive (.zip)
        </button>
        <input
          ref={importInputRef}
          type="file"
          accept=".zip,application/zip"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void handleImport(file);
          }}
        />
      </section>

      {notice ? (
        <div
          role="status"
          className={`mb-5 rounded-xl px-4 py-3 text-sm font-medium ${
            notice.tone === 'success' ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger'
          }`}
        >
          {notice.text}
        </div>
      ) : null}

      <section className="card mb-6 p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-ink">
            <HardDrive size={17} className="text-muted" />
            Local device storage
          </div>
          <span className="mono text-sm text-muted">
            {storage.quota > 0
              ? `${Math.round(storage.percent)}% of ${formatBytes(storage.quota)} used`
              : 'Storage estimate not available'}
          </span>
        </div>
        <div className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-card">
          <div
            className={`h-full rounded-full transition-all ${
              storage.warning ? 'bg-danger' : storage.percent > 50 ? 'bg-warning' : 'bg-success'
            }`}
            style={{ width: `${Math.min(100, Math.max(1, storage.percent))}%` }}
          />
        </div>
        <p className="mt-2 text-xs text-muted">
          {storage.usage > 0 ? `${formatBytes(storage.usage)} stored in IndexedDB (blobs + session records).` : 'No data stored yet.'}{' '}
          Export a .zip archive to back up or move a session.
        </p>
        {storage.warning ? (
          <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-danger">
            <AlertTriangle size={14} />
            Storage is {Math.round(storage.percent)}% full. Export and delete old sessions to keep capture reliable.
          </p>
        ) : null}
      </section>

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="section-title">Recent sessions</h2>
          <span className="text-xs font-semibold text-muted">{summaries.length} stored locally</span>
        </div>

        {loading ? (
          <div className="card flex items-center gap-2 p-6 text-sm text-muted">
            <Loader2 size={16} className="animate-spin" /> Loading sessions…
          </div>
        ) : summaries.length === 0 ? (
          <div className="card-muted p-8 text-center">
            <p className="text-base font-semibold text-ink">No teardown sessions yet.</p>
            <p className="mx-auto mt-1 max-w-md text-sm text-muted">
              Start with a low-risk object such as an unplugged mechanical keyboard or an optical mouse. Use Demo Mode if
              this device has no camera.
            </p>
          </div>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {summaries.map(({ session, stepCount, confirmedStepCount, partCount }) => {
              const openView: ViewName = session.captureMode === 'live' && stepCount === 0 && session.status === 'capturing' ? 'capture' : 'timeline';
              return (
                <li key={session.id} className="card flex flex-col p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="truncate text-base font-bold text-ink">{session.title}</h3>
                      <p className="mt-0.5 truncate text-xs text-muted">
                        {session.objectCategory}
                        {session.deviceModel ? ` · ${session.deviceModel}` : ''}
                        {session.operatorName ? ` · ${session.operatorName}` : ''}
                      </p>
                    </div>
                    <span className={`badge ${STATUS_CLASS[session.status]}`}>{STATUS_LABEL[session.status]}</span>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-1.5 text-xs">
                    <span className="badge bg-card text-ink">{stepCount} step{stepCount === 1 ? '' : 's'}</span>
                    <span className="badge bg-card text-ink">{confirmedStepCount} confirmed</span>
                    <span className="badge bg-card text-ink">{partCount} part{partCount === 1 ? '' : 's'}</span>
                    <span className="badge bg-card text-muted">{session.captureMode === 'live' ? 'Live capture' : 'Video upload'}</span>
                  </div>

                  <p className="mt-2 text-xs text-muted">Created {formatDateTime(session.createdAt)}</p>

                  <div className="mt-4 flex flex-wrap gap-2">
                    <button type="button" className="btn-primary min-h-11 flex-1 px-3 text-sm" onClick={() => onOpenSession(session.id, openView)}>
                      <Camera size={16} />
                      {openView === 'capture' ? 'Open capture' : 'Open timeline'}
                    </button>
                    <button
                      type="button"
                      className="btn-secondary min-h-11 px-3"
                      title="Export session archive (.zip)"
                      aria-label={`Export ${session.title}`}
                      onClick={() => void handleExport(session.id, session.title)}
                    >
                      <Download size={17} />
                    </button>
                    <button
                      type="button"
                      className="btn-secondary min-h-11 px-3 text-danger"
                      title="Delete session and all images"
                      aria-label={`Delete ${session.title}`}
                      onClick={() => setDeletingId(session.id)}
                    >
                      <Trash2 size={17} />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {creationMode ? (
        <NewSessionModal
          initialMode={creationMode}
          onClose={() => setCreationMode(null)}
          onCreated={(session, videoFile) => void handleCreated(session.id, videoFile, session.title)}
        />
      ) : null}

      {deletingId ? (
        <Modal
          title="Delete this session?"
          subtitle="This immediately removes the session record and every linked image blob from this device."
          onClose={() => setDeletingId(null)}
          size="md"
          footer={
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className="btn-secondary" onClick={() => setDeletingId(null)}>
                Keep session
              </button>
              <button
                type="button"
                className="btn-danger"
                onClick={() => {
                  const target = summaries.find((s) => s.session.id === deletingId);
                  if (target) void handleDelete(target.session.id, target.session.title);
                }}
              >
                <Trash2 size={17} />
                Delete permanently
              </button>
            </div>
          }
        >
          <p className="text-sm text-ink">
            Export a .zip archive first if you want to keep a copy. A deleted session cannot be recovered from this
            device.
          </p>
        </Modal>
      ) : null}

      {upload ? (
        <Modal
          title={upload.busy ? 'Processing video teardown' : 'Video processing failed'}
          subtitle={upload.title}
          onClose={() => setUpload(null)}
          locked={upload.busy}
          size="md"
          footer={
            upload.busy ? null : (
              <div className="flex justify-end">
                <button type="button" className="btn-primary" onClick={() => setUpload(null)}>
                  Close
                </button>
              </div>
            )
          }
        >
          {upload.busy ? (
            <div className="flex items-center gap-3 py-4 text-sm text-ink">
              <Loader2 size={20} className="animate-spin text-accent" />
              <span>{upload.message}</span>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="rounded-xl bg-danger-soft px-3 py-2 text-sm font-medium text-danger">{upload.error}</p>
              <p className="text-sm text-muted">
                The session was saved. Check that the backend is running (<code className="rounded bg-card px-1">/health</code>)
                and that USE_MOCK_AI is set for offline AI tests.
              </p>
              <button type="button" className="btn-secondary" onClick={() => void refresh()}>
                <RotateCcw size={16} />
                Refresh list
              </button>
            </div>
          )}
        </Modal>
      ) : null}
    </div>
  );
}
