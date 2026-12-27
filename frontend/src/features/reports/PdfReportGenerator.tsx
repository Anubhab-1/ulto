/**
 * Vector/raster PDF evidence report built with @react-pdf/renderer.
 * Loaded lazily by the report screen so the library stays out of the main bundle.
 */
import { Document, Image, Page, StyleSheet, Text, View, pdf } from '@react-pdf/renderer';
import type { PartRecord, Step } from '../../types/models';
import { DISCLAIMER_TEXT } from '../../types/models';
import { formatDateTime, trayCellCodes } from '../../utils/mathUtils';
import { PART_TYPE_LABELS, TRIGGER_LABELS, stepStatusBadge, stepTitle } from '../common/stepMeta';
import type { ReportData } from './reportData';

const COLORS = {
  ink: '#1F2933',
  muted: '#595959',
  line: '#DFE3E8',
  card: '#F4F5F7',
  accent: '#EB6534',
  warning: '#E3B23C',
  warningSoft: '#FBF1D6',
  success: '#16A34A',
  successSoft: '#DCFCE7',
  danger: '#DC2626',
  dangerSoft: '#FEE2E2',
};

const styles = StyleSheet.create({
  page: {
    paddingTop: 32,
    paddingBottom: 70,
    paddingHorizontal: 34,
    fontFamily: 'Helvetica',
    fontSize: 8.6,
    color: COLORS.ink,
    backgroundColor: '#FFFFFF',
  },
  footer: {
    position: 'absolute',
    bottom: 20,
    left: 34,
    right: 34,
    borderTopWidth: 1,
    borderTopColor: COLORS.line,
    paddingTop: 6,
  },
  footerDisclaimer: { fontSize: 6.4, color: COLORS.muted, lineHeight: 1.35 },
  footerMeta: { marginTop: 3, flexDirection: 'row', justifyContent: 'space-between', fontSize: 6.4, color: '#7B828C' },
  stampRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 },
  stampLabel: { fontSize: 7, letterSpacing: 1.6, color: COLORS.accent, fontFamily: 'Helvetica-Bold', marginBottom: 3 },
  title: { fontSize: 20, fontFamily: 'Helvetica-Bold', lineHeight: 1.15, marginBottom: 3 },
  subtitle: { fontSize: 9.5, color: COLORS.muted },
  stampBox: {
    borderWidth: 1.5,
    borderColor: COLORS.ink,
    borderRadius: 6,
    paddingVertical: 6,
    paddingHorizontal: 9,
    alignItems: 'center',
    marginLeft: 12,
  },
  stampBoxTop: { fontSize: 8, fontFamily: 'Helvetica-Bold', letterSpacing: 0.8 },
  stampBoxBottom: { fontSize: 6.6, color: COLORS.muted, marginTop: 2, letterSpacing: 0.6 },
  metaGrid: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: 10 },
  metaCell: { width: '25%', paddingRight: 8, marginBottom: 6 },
  metaKey: { fontSize: 6.6, color: COLORS.muted, letterSpacing: 0.6, textTransform: 'uppercase', marginBottom: 1 },
  metaValue: { fontSize: 8.6, fontFamily: 'Helvetica-Bold' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginBottom: 12 },
  chip: { backgroundColor: COLORS.card, borderRadius: 10, paddingVertical: 3, paddingHorizontal: 8, fontSize: 7.6 },
  chipStrong: { backgroundColor: COLORS.ink, color: '#FFFFFF' },
  sectionTitle: { fontSize: 11.5, fontFamily: 'Helvetica-Bold', marginBottom: 5, marginTop: 4 },
  table: { borderWidth: 1, borderColor: COLORS.line, borderRadius: 4, marginBottom: 10 },
  tableRow: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: COLORS.line, paddingVertical: 4, paddingHorizontal: 6 },
  tableRowLast: { flexDirection: 'row', paddingVertical: 4, paddingHorizontal: 6 },
  tableHead: { backgroundColor: COLORS.card, fontFamily: 'Helvetica-Bold', fontSize: 7 },
  colCell: { width: '9%', fontFamily: 'Helvetica-Bold' },
  colPart: { width: '30%' },
  colType: { width: '16%', color: COLORS.muted },
  colQty: { width: '8%', textAlign: 'center' },
  colStep: { width: '12%' },
  colStatus: { width: '25%' },
  emptyText: { color: COLORS.muted, fontSize: 8, paddingVertical: 6, paddingHorizontal: 6 },
  pageHeading: {
    fontSize: 11,
    fontFamily: 'Helvetica-Bold',
    marginBottom: 8,
    paddingBottom: 4,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.line,
  },
  stepBlock: { borderWidth: 1, borderColor: COLORS.line, borderRadius: 6, padding: 9, marginBottom: 10 },
  stepHead: { flexDirection: 'row', alignItems: 'center', marginBottom: 6 },
  stepBadge: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: COLORS.ink,
    color: '#FFFFFF',
    fontFamily: 'Helvetica-Bold',
    fontSize: 8,
    textAlign: 'center',
    lineHeight: 1.6,
    marginRight: 6,
  },
  stepTitle: { flex: 1, fontSize: 10.5, fontFamily: 'Helvetica-Bold', lineHeight: 1.25 },
  statusBadge: { borderRadius: 8, paddingVertical: 2, paddingHorizontal: 6, fontSize: 6.8, fontFamily: 'Helvetica-Bold', marginLeft: 6 },
  statusSuccess: { backgroundColor: COLORS.successSoft, color: COLORS.success },
  statusWarning: { backgroundColor: COLORS.warningSoft, color: '#7A5A10' },
  statusDanger: { backgroundColor: COLORS.dangerSoft, color: COLORS.danger },
  statusNeutral: { backgroundColor: COLORS.card, color: COLORS.muted },
  platesRow: { flexDirection: 'row', gap: 8, marginBottom: 6 },
  plateWrap: { flex: 1 },
  plate: { width: '100%', height: 108, objectFit: 'cover', borderRadius: 4, backgroundColor: COLORS.card },
  plateLabel: { fontSize: 6.4, color: COLORS.muted, letterSpacing: 0.8, marginBottom: 2, fontFamily: 'Helvetica-Bold' },
  detailRow: { flexDirection: 'row', marginBottom: 2 },
  detailKey: { width: 86, fontSize: 7.4, color: COLORS.muted, fontFamily: 'Helvetica-Bold' },
  detailValue: { flex: 1, fontSize: 8.2, lineHeight: 1.35 },
  warnBox: { backgroundColor: COLORS.warningSoft, borderRadius: 4, padding: 5, marginTop: 4 },
  warnText: { fontSize: 7.6, color: '#7A5A10', lineHeight: 1.35 },
  closeupsRow: { flexDirection: 'row', gap: 5, marginTop: 4 },
  closeup: { width: 44, height: 44, borderRadius: 3, objectFit: 'cover', backgroundColor: COLORS.card },
  disclaimerBlock: { backgroundColor: COLORS.card, borderRadius: 6, padding: 8, marginTop: 8 },
  disclaimerTitle: { fontSize: 7.4, fontFamily: 'Helvetica-Bold', letterSpacing: 0.6, marginBottom: 3, textTransform: 'uppercase' },
  disclaimerText: { fontSize: 7.8, color: COLORS.ink, lineHeight: 1.4 },
});

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function statusStyle(tone: string): { backgroundColor: string; color: string } {
  if (tone === 'success') return styles.statusSuccess;
  if (tone === 'warning') return styles.statusWarning;
  if (tone === 'danger') return styles.statusDanger;
  return styles.statusNeutral;
}

function ReportFooter({ sessionTitle }: { sessionTitle: string }) {
  return (
    <View fixed style={styles.footer}>
      <Text style={styles.footerDisclaimer}>{DISCLAIMER_TEXT}</Text>
      <View style={styles.footerMeta}>
        <Text>Ulto Document Stamp · {sessionTitle}</Text>
        <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
      </View>
    </View>
  );
}

function PartsTable({ parts, steps }: { parts: PartRecord[]; steps: Step[] }) {
  return (
    <View style={styles.table}>
      <View style={[styles.tableRow, styles.tableHead]}>
        <Text style={styles.colCell}>Cell</Text>
        <Text style={styles.colPart}>Part</Text>
        <Text style={styles.colType}>Type</Text>
        <Text style={styles.colQty}>Qty</Text>
        <Text style={styles.colStep}>Origin</Text>
        <Text style={styles.colStatus}>Verification</Text>
      </View>
      {parts.length === 0 ? (
        <Text style={styles.emptyText}>No parts were mapped to the tray for this session.</Text>
      ) : (
        parts.map((part, i) => {
          const origin = steps.find((s) => s.id === part.sourceStepId);
          return (
            <View key={part.id} style={i === parts.length - 1 ? styles.tableRowLast : styles.tableRow}>
              <Text style={styles.colCell}>{part.trayCellCode}</Text>
              <Text style={styles.colPart}>{part.label}</Text>
              <Text style={styles.colType}>{PART_TYPE_LABELS[part.partType]}</Text>
              <Text style={styles.colQty}>{part.quantity !== null ? String(part.quantity) : '—'}</Text>
              <Text style={styles.colStep}>{origin ? `Step ${origin.sequence}` : '—'}</Text>
              <Text style={styles.colStatus}>
                {part.verificationState === 'user_confirmed' ? 'Operator confirmed' : 'AI suggested'} ·{' '}
                {part.reconciledInReassembly ? 'reconciled' : 'not reconciled'}
              </Text>
            </View>
          );
        })
      )}
    </View>
  );
}

function StepBlock({ step, parts, images }: { step: Step; parts: PartRecord[]; images: Record<string, string> }) {
  const badge = stepStatusBadge(step);
  const stepParts = parts.filter((p) => p.sourceStepId === step.id);
  const before = images[step.beforeAssetId];
  const after = images[step.afterAssetId];
  const ai = step.aiSuggestion;

  return (
    <View style={styles.stepBlock} wrap={false}>
      <View style={styles.stepHead}>
        <Text style={styles.stepBadge}>{step.sequence}</Text>
        <Text style={styles.stepTitle}>{stepTitle(step)}</Text>
        <Text style={[styles.statusBadge, statusStyle(badge.tone)]}>{badge.label}</Text>
      </View>
      <View style={styles.platesRow}>
        <View style={styles.plateWrap}>
          <Text style={styles.plateLabel}>BEFORE</Text>
          {before ? <Image src={before} style={styles.plate} /> : <View style={styles.plate} />}
        </View>
        <View style={styles.plateWrap}>
          <Text style={styles.plateLabel}>AFTER</Text>
          {after ? <Image src={after} style={styles.plate} /> : <View style={styles.plate} />}
        </View>
      </View>
      <View style={styles.detailRow}>
        <Text style={styles.detailKey}>Recorded action</Text>
        <Text style={styles.detailValue}>{step.confirmedAction.trim() || 'Not confirmed by operator'}</Text>
      </View>
      <View style={styles.detailRow}>
        <Text style={styles.detailKey}>Trigger</Text>
        <Text style={styles.detailValue}>{TRIGGER_LABELS[step.triggerSource]}</Text>
      </View>
      <View style={styles.detailRow}>
        <Text style={styles.detailKey}>Parts extraction</Text>
        <Text style={styles.detailValue}>
          {stepParts.length > 0
            ? stepParts
                .map(
                  (p) =>
                    `${p.quantity !== null ? `${p.quantity}x ` : ''}${p.label} (${PART_TYPE_LABELS[p.partType]}) → Tray cell ${p.trayCellCode}`,
                )
                .join('; ')
            : 'None mapped'}
        </Text>
      </View>
      {step.operatorNotes.trim() ? (
        <View style={styles.detailRow}>
          <Text style={styles.detailKey}>Operator notes</Text>
          <Text style={styles.detailValue}>{step.operatorNotes.trim()}</Text>
        </View>
      ) : null}
      <View style={styles.detailRow}>
        <Text style={styles.detailKey}>Reassembly note</Text>
        <Text style={styles.detailValue}>
          {step.reassemblyWarning?.trim() ||
            ai?.suggested_reassembly.trim() ||
            'No special note recorded for the reverse action.'}
        </Text>
      </View>
      {ai && (step.state === 'candidate' || ai.review_required) ? (
        <View style={styles.warnBox}>
          <Text style={styles.warnText}>
            AI suggestion ({ai.model_used}
            {ai.is_mock ? ', mock' : ''}) is advisory and unconfirmed
            {ai.uncertainties.length > 0 ? `. Uncertainties: ${ai.uncertainties.join('; ')}` : '.'}
          </Text>
        </View>
      ) : null}
      {!step.isReversible ? (
        <View style={styles.warnBox}>
          <Text style={styles.warnText}>
            NON-REVERSIBLE STEP: {step.reassemblyWarning || 'Check adhesive, snap-stress or damaged clips before reversing.'}
          </Text>
        </View>
      ) : null}
      {step.closeupAssetIds.length > 0 ? (
        <View style={styles.closeupsRow}>
          {step.closeupAssetIds.map((id) =>
            images[id] ? <Image key={id} src={images[id]} style={styles.closeup} /> : null,
          )}
        </View>
      ) : null}
    </View>
  );
}

export function UltoReportDocument({ data }: { data: ReportData }) {
  const { session, steps, parts, images } = data;
  const confirmed = steps.filter((s) => s.state === 'confirmed' || s.state === 'edited');
  const cells = trayCellCodes(session.trayGridConfig.rows, session.trayGridConfig.cols);
  const usedCells = new Set(parts.map((p) => p.trayCellCode));
  const hazardous = confirmed.filter((s) => !s.isReversible || s.reassemblyWarning);
  const stepPages = chunk(steps, 2);

  return (
    <Document
      title={`Ulto Disassembly Evidence Report — ${session.title}`}
      author={session.operatorName || 'Ulto operator'}
      subject="Disassembly evidence, parts ledger and reverse reassembly record"
      creator="Ulto"
    >
      {/* Cover / summary page */}
      <Page size="A4" style={styles.page}>
        <ReportFooter sessionTitle={session.title} />
        <View style={styles.stampRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.stampLabel}>ULTO DOCUMENT STAMP · DISASSEMBLY EVIDENCE REPORT</Text>
            <Text style={styles.title}>{session.title}</Text>
            <Text style={styles.subtitle}>
              {session.objectCategory}
              {session.deviceModel ? ` · ${session.deviceModel}` : ''}
            </Text>
          </View>
          <View style={styles.stampBox}>
            <Text style={styles.stampBoxTop}>ULTO</Text>
            <Text style={styles.stampBoxBottom}>REPAIR MEMORY</Text>
            <Text style={styles.stampBoxBottom}>ASSISTED RECORD</Text>
          </View>
        </View>

        <View style={styles.metaGrid}>
          <View style={styles.metaCell}>
            <Text style={styles.metaKey}>Operator</Text>
            <Text style={styles.metaValue}>{session.operatorName || 'Not recorded'}</Text>
          </View>
          <View style={styles.metaCell}>
            <Text style={styles.metaKey}>Session started</Text>
            <Text style={styles.metaValue}>{formatDateTime(session.createdAt)}</Text>
          </View>
          <View style={styles.metaCell}>
            <Text style={styles.metaKey}>Report generated</Text>
            <Text style={styles.metaValue}>{formatDateTime(data.generatedAt)}</Text>
          </View>
          <View style={styles.metaCell}>
            <Text style={styles.metaKey}>Capture mode</Text>
            <Text style={styles.metaValue}>{session.captureMode === 'live' ? 'Live edge capture' : 'Video upload'}</Text>
          </View>
          <View style={styles.metaCell}>
            <Text style={styles.metaKey}>Tray layout</Text>
            <Text style={styles.metaValue}>
              {session.trayGridConfig.rows} × {session.trayGridConfig.cols} ({cells[0] ?? 'A1'}–{cells[cells.length - 1] ?? 'B4'})
            </Text>
          </View>
          <View style={styles.metaCell}>
            <Text style={styles.metaKey}>Safety gate confirmed</Text>
            <Text style={styles.metaValue}>{formatDateTime(session.safetyConfirmedAt)}</Text>
          </View>
          <View style={styles.metaCell}>
            <Text style={styles.metaKey}>Status</Text>
            <Text style={styles.metaValue}>{session.status}</Text>
          </View>
        </View>

        <View style={styles.chipRow}>
          <Text style={[styles.chip, styles.chipStrong]}>{steps.length} steps</Text>
          <Text style={styles.chip}>{confirmed.length} confirmed</Text>
          <Text style={styles.chip}>
            {parts.length} part group{parts.length === 1 ? '' : 's'}
          </Text>
          <Text style={styles.chip}>{usedCells.size} tray cell{usedCells.size === 1 ? '' : 's'} used</Text>
          {hazardous.length > 0 ? (
            <Text style={[styles.chip, styles.statusDanger]}>{hazardous.length} non-reversible step{hazardous.length === 1 ? '' : 's'}</Text>
          ) : null}
        </View>

        <Text style={styles.sectionTitle}>Parts ledger</Text>
        <PartsTable parts={parts} steps={steps} />

        <Text style={styles.sectionTitle}>Reassembly verification log</Text>
        <View style={styles.table}>
          <View style={[styles.tableRow, styles.tableHead]}>
            <Text style={styles.colCell}>Cell</Text>
            <Text style={[styles.colPart, { width: '55%' }]}>Contents</Text>
            <Text style={{ width: '36%' }}>Final verification</Text>
          </View>
          {cells.map((code, i) => {
            const cellParts = parts.filter((p) => p.trayCellCode === code);
            const reconciled = cellParts.length > 0 && cellParts.every((p) => p.reconciledInReassembly);
            return (
              <View key={code} style={i === cells.length - 1 ? styles.tableRowLast : styles.tableRow}>
                <Text style={styles.colCell}>{code}</Text>
                <Text style={[styles.colPart, { width: '55%' }]}>
                  {cellParts.length === 0
                    ? 'No parts recorded'
                    : cellParts
                        .map((p) => `${p.quantity !== null ? `${p.quantity}x ` : ''}${p.label}`)
                        .join('; ')}
                </Text>
                <Text style={{ width: '36%' }}>
                  {cellParts.length === 0
                    ? 'Empty cell — verified by operator checklist'
                    : reconciled
                      ? 'Parts returned and reconciled'
                      : 'Not reconciled — check tray'}
                </Text>
              </View>
            );
          })}
        </View>

        {hazardous.length > 0 ? (
          <View style={styles.warnBox}>
            <Text style={styles.warnText}>
              Extra care required:{' '}
              {hazardous.map((s) => `Step ${s.sequence} (${s.reassemblyWarning || 'marked non-reversible'})`).join('; ')}.
            </Text>
          </View>
        ) : null}

        <View style={styles.disclaimerBlock}>
          <Text style={styles.disclaimerTitle}>Mandatory legal disclaimer</Text>
          <Text style={styles.disclaimerText}>{DISCLAIMER_TEXT}</Text>
        </View>
      </Page>

      {/* Evidence pages: two steps per page */}
      {stepPages.length === 0 ? (
        <Page size="A4" style={styles.page}>
          <ReportFooter sessionTitle={session.title} />
          <Text style={styles.pageHeading}>Step evidence</Text>
          <Text style={styles.emptyText}>No steps were recorded in this session.</Text>
        </Page>
      ) : (
        stepPages.map((pair, pageIdx) => (
          <Page key={pageIdx} size="A4" style={styles.page}>
            <ReportFooter sessionTitle={session.title} />
            <Text style={styles.pageHeading}>
              Step evidence · {pair[0]?.sequence}
              {pair.length > 1 ? `–${pair[pair.length - 1]?.sequence}` : ''}
            </Text>
            {pair.map((step) => (
              <StepBlock key={step.id} step={step} parts={parts} images={images} />
            ))}
          </Page>
        ))
      )}
    </Document>
  );
}

export async function generatePdfBlob(data: ReportData): Promise<Blob> {
  const instance = pdf(<UltoReportDocument data={data} />);
  return instance.toBlob();
}
