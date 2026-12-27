/** Loads and prepares all data needed by the printable view and the PDF report. */
import { getAssetsByIds, getSession, listDependencies, listParts, listSteps } from '../../db/repositories';
import type { ActionDependency, PartRecord, Session, Step } from '../../types/models';
import { blobToDataUrl } from '../../utils/blobUtils';

export interface ReportData {
  session: Session;
  /** Active steps in sequence order (rejected and merged steps are excluded). */
  steps: Step[];
  parts: PartRecord[];
  dependencies: ActionDependency[];
  /** assetId -> data URL (PDF embedding only; the live UI uses object URLs). */
  images: Record<string, string>;
  generatedAt: string;
}

export async function loadReportData(sessionId: string): Promise<ReportData | null> {
  const session = await getSession(sessionId);
  if (!session) return null;
  const [allSteps, parts, dependencies] = await Promise.all([
    listSteps(sessionId, true),
    listParts(sessionId),
    listDependencies(sessionId),
  ]);
  const steps = allSteps.filter((s) => s.state !== 'rejected' && s.state !== 'merged');
  const assetIds = new Set<string>();
  for (const step of steps) {
    assetIds.add(step.beforeAssetId);
    assetIds.add(step.afterAssetId);
    for (const id of step.closeupAssetIds) assetIds.add(id);
  }
  const assets = await getAssetsByIds(Array.from(assetIds));
  const images: Record<string, string> = {};
  await Promise.all(
    Array.from(assets.values()).map(async (asset) => {
      try {
        images[asset.id] = await blobToDataUrl(asset.blob);
      } catch {
        // image omitted if it cannot be read
      }
    }),
  );
  return {
    session,
    steps,
    parts,
    dependencies,
    images,
    generatedAt: new Date().toISOString(),
  };
}

export function reportFilename(session: Session, extension: string): string {
  const slug = session.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `ulto-${slug || 'session'}-report.${extension}`;
}
