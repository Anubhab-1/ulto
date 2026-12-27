import {
  AlertTriangle,
  ArrowLeft,
  Download,
  FileArchive,
  FileText,
  Loader2,
  Printer,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { exportSessionZip } from '../../db/exportBundle';
import type { ViewName } from '../../app/routes';
import { DISCLAIMER_TEXT } from '../../types/models';
import { downloadBlob } from '../../utils/blobUtils';
import { formatDateTime, trayCellCodes } from '../../utils/mathUtils';
import { EvidenceImage } from '../common/EvidenceImage';
import { PART_TYPE_LABELS, TRIGGER_LABELS, stepStatusBadge, stepTitle, TONE_CLASS } from '../common/stepMeta';
import { loadReportData, reportFilename, type ReportData } from './reportData';

interface PrintableReportViewProps {
  sessionId: string;
  onNavigate: (view: ViewName) => void;
}

export function PrintableReportView({ sessionId, onNavigate }: PrintableReportViewProps) {
  const [data, setData] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  const load = useCallback(async () => {
    const loaded = await loadReportData(sessionId);
    setData(loaded);
    setLoading(false);
  }, [sessionId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleDownloadPdf = async (): Promise<void> => {
    if (!data || pdfBusy) return;
    setPdfBusy(true);
    setNotice(null);
    try {
      // Lazy-load the PDF engine only when the operator asks for the file.
      const { generatePdfBlob } = await import('./PdfReportGenerator');
      const blob = await generatePdfBlob(data);
      downloadBlob(blob, reportFilename(data.session, 'pdf'));
      setNotice({ tone: 'success', text: 'PDF evidence report generated and downloaded.' });
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? `PDF generation failed: ${err.message}` : 'PDF generation failed.',
      });
    } finally {
      setPdfBusy(false);
    }
  };

  const handleExportZip = async (): Promise<void> => {
    if (!data) return;
    try {
      const exported = await exportSessionZip(data.session.id);
      downloadBlob(exported.blob, exported.filename);
      setNotice({ tone: 'success', text: `Exported ${exported.filename}.` });
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Export failed.' });
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 px-4 py-24 text-sm text-muted">
        <Loader2 size={18} className="animate-spin" /> Building report…
      </div>
    );
  }

  if (!data) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="text-xl font-bold text-ink">Session not found</h1>
        <button type="button" className="btn-primary mt-4" onClick={() => onNavigate('home')}>
          Back to sessions
        </button>
      </div>
    );
  }

  const { session, steps, parts } = data;
  const confirmed = steps.filter((s) => s.state === 'confirmed' || s.state === 'edited');
  const cells = trayCellCodes(session.trayGridConfig.rows, session.trayGridConfig.cols);
  const hazardous = confirmed.filter((s) => !s.isReversible || s.reassemblyWarning);

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-5 sm:px-6">
      {/* Action bar (never printed) */}
      <div className="no-print mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold tracking-[0.18em] text-accent uppercase">Print-ready report</p>
          <h1 className="text-xl font-extrabold tracking-tight text-ink sm:text-2xl">Evidence dossier</h1>
          <p className="mt-0.5 text-xs text-muted">
            A4 layout · {steps.length} step{steps.length === 1 ? '' : 's'} · {parts.length} part group{parts.length === 1 ? '' : 's'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary min-h-11 px-3 text-sm" onClick={() => onNavigate('timeline')}>
            <ArrowLeft size={16} /> Timeline
          </button>
          <button type="button" className="btn-secondary min-h-11 px-3 text-sm" onClick={() => void handleExportZip()}>
            <FileArchive size={16} /> Export .zip
          </button>
          <button type="button" className="btn-secondary min-h-11 px-3 text-sm" onClick={() => window.print()}>
            <Printer size={16} /> Print
          </button>
          <button type="button" className="btn-primary min-h-11 px-3 text-sm" onClick={() => void handleDownloadPdf()} disabled={pdfBusy}>
            {pdfBusy ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
            {pdfBusy ? 'Generating PDF…' : 'Download PDF'}
          </button>
        </div>
      </div>

      {notice ? (
        <div
          role="status"
          className={`no-print mb-4 rounded-xl px-3.5 py-2.5 text-sm font-medium ${
            notice.tone === 'success' ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger'
          }`}
        >
          {notice.text}
        </div>
      ) : null}

      {/* Printable sheet */}
      <article className="rounded-2xl border border-line bg-white p-5 shadow-sm print:rounded-none print:border-0 print:p-0 print:shadow-none sm:p-8">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-ink pb-4">
          <div className="min-w-0">
            <p className="text-[11px] font-extrabold tracking-[0.2em] text-accent uppercase">
              Ulto document stamp · Disassembly evidence report
            </p>
            <h2 className="mt-1 text-2xl font-extrabold tracking-tight text-ink">{session.title}</h2>
            <p className="mt-1 text-sm text-muted">
              {session.objectCategory}
              {session.deviceModel ? ` · ${session.deviceModel}` : ''}
            </p>
          </div>
          <div className="rounded-lg border-2 border-ink px-3 py-2 text-center">
            <p className="text-xs font-extrabold tracking-[0.16em] text-ink">ULTO</p>
            <p className="text-[9px] font-semibold tracking-[0.12em] text-muted uppercase">Repair memory</p>
            <p className="text-[9px] font-semibold tracking-[0.12em] text-muted uppercase">Assisted record</p>
          </div>
        </header>

        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-[10px] font-bold tracking-wider text-muted uppercase">Operator</dt>
            <dd className="font-semibold text-ink">{session.operatorName || 'Not recorded'}</dd>
          </div>
          <div>
            <dt className="text-[10px] font-bold tracking-wider text-muted uppercase">Session date</dt>
            <dd className="font-semibold text-ink">{formatDateTime(session.createdAt)}</dd>
          </div>
          <div>
            <dt className="text-[10px] font-bold tracking-wider text-muted uppercase">Generated</dt>
            <dd className="font-semibold text-ink">{formatDateTime(data.generatedAt)}</dd>
          </div>
          <div>
            <dt className="text-[10px] font-bold tracking-wider text-muted uppercase">Tray layout</dt>
            <dd className="font-semibold text-ink">
              {session.trayGridConfig.rows} × {session.trayGridConfig.cols} ({cells[0] ?? 'A1'}–{cells[cells.length - 1] ?? 'B4'})
            </dd>
          </div>
        </dl>

        <div className="mt-4 flex flex-wrap gap-1.5 text-xs">
          <span className="badge bg-ink text-white">{steps.length} steps</span>
          <span className="badge bg-card text-ink">{confirmed.length} confirmed</span>
          <span className="badge bg-card text-ink">
            {parts.length} part group{parts.length === 1 ? '' : 's'}
          </span>
          <span className="badge bg-card text-ink">{session.captureMode === 'live' ? 'Live edge capture' : 'Video upload'}</span>
          {hazardous.length > 0 ? (
            <span className="badge bg-danger-soft text-danger">{hazardous.length} non-reversible</span>
          ) : null}
        </div>

        {/* Steps: two per printed page */}
        <section className="mt-6">
          <h3 className="mb-3 border-b border-line pb-1.5 text-base font-extrabold text-ink">Step evidence</h3>
          {steps.length === 0 ? (
            <p className="text-sm text-muted">No steps were recorded in this session.</p>
          ) : (
            <div className="space-y-4">
              {steps.map((step) => {
                const badge = stepStatusBadge(step);
                const stepParts = parts.filter((p) => p.sourceStepId === step.id);
                return (
                  <div key={step.id} className="break-inside-avoid rounded-xl border border-line p-4 print:rounded-none">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ink text-xs font-extrabold text-white">
                        {step.sequence}
                      </span>
                      <h4 className="min-w-0 flex-1 text-base font-bold text-ink">{stepTitle(step)}</h4>
                      <span className={`badge ${TONE_CLASS[badge.tone]}`}>{badge.label}</span>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-3">
                      <EvidenceImage assetId={step.beforeAssetId} alt="Before" label="Before" className="aspect-video rounded-lg border border-line" />
                      <EvidenceImage assetId={step.afterAssetId} alt="After" label="After" className="aspect-video rounded-lg border border-line" />
                    </div>
                    <dl className="mt-3 space-y-1.5 text-sm">
                      <div className="flex gap-2">
                        <dt className="w-32 shrink-0 text-xs font-bold text-muted uppercase">Recorded action</dt>
                        <dd className="text-ink">{step.confirmedAction.trim() || 'Not confirmed by operator'}</dd>
                      </div>
                      <div className="flex gap-2">
                        <dt className="w-32 shrink-0 text-xs font-bold text-muted uppercase">Trigger</dt>
                        <dd className="text-ink">{TRIGGER_LABELS[step.triggerSource]}</dd>
                      </div>
                      <div className="flex gap-2">
                        <dt className="w-32 shrink-0 text-xs font-bold text-muted uppercase">Parts extraction</dt>
                        <dd className="text-ink">
                          {stepParts.length > 0
                            ? stepParts
                                .map(
                                  (p) =>
                                    `${p.quantity !== null ? `${p.quantity}x ` : ''}${p.label} (${PART_TYPE_LABELS[p.partType]}) → Tray cell ${p.trayCellCode}`,
                                )
                                .join('; ')
                            : 'None mapped'}
                        </dd>
                      </div>
                      {step.operatorNotes.trim() ? (
                        <div className="flex gap-2">
                          <dt className="w-32 shrink-0 text-xs font-bold text-muted uppercase">Operator notes</dt>
                          <dd className="whitespace-pre-line text-ink">{step.operatorNotes.trim()}</dd>
                        </div>
                      ) : null}
                      <div className="flex gap-2">
                        <dt className="w-32 shrink-0 text-xs font-bold text-muted uppercase">Reassembly note</dt>
                        <dd className="text-ink">
                          {step.reassemblyWarning?.trim() ||
                            step.aiSuggestion?.suggested_reassembly.trim() ||
                            'No special note recorded for the reverse action.'}
                        </dd>
                      </div>
                    </dl>
                    {!step.isReversible ? (
                      <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-warning-soft px-2.5 py-1.5 text-xs font-medium text-[#7a5a10]">
                        <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                        Non-reversible step: {step.reassemblyWarning || 'Check adhesive, snap-stress or damaged clips before reversing.'}
                      </p>
                    ) : null}
                    {step.closeupAssetIds.length > 0 ? (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {step.closeupAssetIds.map((id) => (
                          <EvidenceImage key={id} assetId={id} alt="Close-up" className="h-16 w-16 rounded-lg border border-line" />
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Parts ledger table */}
        <section className="mt-6">
          <h3 className="mb-2 text-base font-extrabold text-ink">Parts ledger</h3>
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full text-left text-sm">
              <thead className="bg-card text-[11px] tracking-wide text-muted uppercase">
                <tr>
                  <th className="px-3 py-2">Cell</th>
                  <th className="px-3 py-2">Part</th>
                  <th className="px-3 py-2">Type</th>
                  <th className="px-3 py-2 text-center">Qty</th>
                  <th className="px-3 py-2">Origin step</th>
                  <th className="px-3 py-2">Verification</th>
                </tr>
              </thead>
              <tbody>
                {parts.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-3 text-muted">
                      No parts were mapped to the tray for this session.
                    </td>
                  </tr>
                ) : (
                  parts.map((part) => {
                    const origin = steps.find((s) => s.id === part.sourceStepId);
                    return (
                      <tr key={part.id} className="border-t border-line">
                        <td className="px-3 py-2 font-extrabold text-ink">{part.trayCellCode}</td>
                        <td className="px-3 py-2 text-ink">{part.label}</td>
                        <td className="px-3 py-2 text-muted">{PART_TYPE_LABELS[part.partType]}</td>
                        <td className="mono px-3 py-2 text-center text-ink">{part.quantity ?? '—'}</td>
                        <td className="px-3 py-2 text-ink">{origin ? `Step ${origin.sequence}` : '—'}</td>
                        <td className="px-3 py-2 text-muted">
                          {part.verificationState === 'user_confirmed' ? 'Operator confirmed' : 'AI suggested'} ·{' '}
                          {part.reconciledInReassembly ? 'reconciled' : 'not reconciled'}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Reassembly verification log */}
        <section className="mt-6">
          <h3 className="mb-2 text-base font-extrabold text-ink">Reassembly verification log</h3>
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full text-left text-sm">
              <thead className="bg-card text-[11px] tracking-wide text-muted uppercase">
                <tr>
                  <th className="px-3 py-2">Cell</th>
                  <th className="px-3 py-2">Contents</th>
                  <th className="px-3 py-2">Final verification</th>
                </tr>
              </thead>
              <tbody>
                {cells.map((code) => {
                  const cellParts = parts.filter((p) => p.trayCellCode === code);
                  const reconciled = cellParts.length > 0 && cellParts.every((p) => p.reconciledInReassembly);
                  return (
                    <tr key={code} className="border-t border-line">
                      <td className="px-3 py-2 font-extrabold text-ink">{code}</td>
                      <td className="px-3 py-2 text-ink">
                        {cellParts.length === 0
                          ? 'No parts recorded'
                          : cellParts.map((p) => `${p.quantity !== null ? `${p.quantity}x ` : ''}${p.label}`).join('; ')}
                      </td>
                      <td className="px-3 py-2 text-muted">
                        {cellParts.length === 0
                          ? 'Empty cell — verified by operator checklist'
                          : reconciled
                            ? 'Parts returned and reconciled'
                            : 'Not reconciled — check tray'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {hazardous.length > 0 ? (
          <section className="mt-4 rounded-xl bg-warning-soft px-3.5 py-2.5 text-sm text-[#7a5a10]">
            <span className="font-bold">Extra care required: </span>
            {hazardous.map((s) => `Step ${s.sequence} (${s.reassemblyWarning || 'marked non-reversible'})`).join('; ')}.
          </section>
        ) : null}

        <footer className="mt-6 rounded-xl bg-card p-4">
          <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-extrabold tracking-wide text-ink uppercase">
            <FileText size={14} /> Mandatory legal disclaimer
          </p>
          <p className="text-xs leading-relaxed text-ink">{DISCLAIMER_TEXT}</p>
          <p className="mt-2 text-[11px] text-muted">
            Ulto Document Stamp · {session.title} · {formatDateTime(data.generatedAt)}
          </p>
        </footer>
      </article>
    </div>
  );
}
