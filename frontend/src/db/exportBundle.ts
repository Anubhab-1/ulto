/**
 * Session archive (.zip) export / import.
 *
 * Layout:
 *   /session.json           relational document (session, steps, parts, dependencies)
 *   /images/<assetId>.jpg   raw binary image payloads
 */
import JSZip from 'jszip';
import { buildSessionArchive, restoreSessionArchive, deleteSession } from './repositories';
import { sessionArchiveSchema } from '../types/schemas';
import type { EvidenceAsset, SessionArchive, UUID } from '../types/models';

function safeFilename(title: string): string {
  const cleaned = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'session';
}

function extensionForMime(mime: string): string {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  return 'jpg';
}

export interface ExportedArchive {
  blob: Blob;
  filename: string;
  sessionId: UUID;
}

export async function exportSessionZip(sessionId: UUID): Promise<ExportedArchive> {
  const bundle = await buildSessionArchive(sessionId);
  if (!bundle) throw new Error('Session not found');

  const zip = new JSZip();
  zip.file('session.json', JSON.stringify(bundle.archive, null, 2));

  const folder = zip.folder('images');
  if (!folder) throw new Error('Unable to create images folder in archive');
  for (const asset of bundle.assets) {
    // Blobs are written as raw bytes; never base64 inside session.json.
    folder.file(`${asset.id}.${extensionForMime(asset.mimeType)}`, asset.blob);
  }

  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  return {
    blob,
    filename: `ulto-${safeFilename(bundle.archive.session.title)}-${bundle.archive.session.id.slice(0, 8)}.zip`,
    sessionId,
  };
}

export interface ImportedArchive {
  sessionId: UUID;
  session: SessionArchive['session'];
  assetCount: number;
  stepCount: number;
}

/** Validate and restore a .zip session archive fully offline. */
export async function importSessionZip(file: Blob): Promise<ImportedArchive> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(file);
  } catch {
    throw new Error('The file is not a valid .zip archive.');
  }

  const jsonEntry = zip.file('session.json');
  if (!jsonEntry) throw new Error('Archive is missing session.json.');
  const rawJson: unknown = JSON.parse(await jsonEntry.async('string'));
  const parsed = sessionArchiveSchema.safeParse(rawJson);
  if (!parsed.success) {
    throw new Error(`Invalid session archive: ${parsed.error.issues[0]?.message ?? 'schema mismatch'}`);
  }
  const archive = parsed.data as unknown as SessionArchive;
  const { session } = archive;

  // Collect every referenced asset id.
  const referenced = new Set<UUID>();
  for (const step of archive.steps) {
    referenced.add(step.beforeAssetId);
    referenced.add(step.afterAssetId);
    for (const id of step.closeupAssetIds) referenced.add(id);
  }

  const assets: EvidenceAsset[] = [];
  const imageFiles = Object.keys(zip.files).filter((name) => name.startsWith('images/') && !zip.files[name]?.dir);
  const imageLookup = new Map<UUID, JSZip.JSZipObject>();
  for (const name of imageFiles) {
    const entry = zip.files[name];
    if (!entry) continue;
    const base = name.slice('images/'.length);
    const id = base.replace(/\.(jpg|jpeg|png|webp)$/i, '');
    imageLookup.set(id, entry);
  }

  const missing: UUID[] = [];
  for (const id of referenced) {
    const entry = imageLookup.get(id);
    if (!entry) {
      missing.push(id);
      continue;
    }
    const bytes = await entry.async('uint8array');
    const ext = entry.name.split('.').pop()?.toLowerCase() ?? 'jpg';
    const mimeType: EvidenceAsset['mimeType'] = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
    const blob = new Blob([bytes], { type: mimeType });
    const step = archive.steps.find((s) => s.beforeAssetId === id || s.afterAssetId === id || s.closeupAssetIds.includes(id));
    const kind: EvidenceAsset['kind'] =
      step && step.beforeAssetId === id ? 'before' : step && step.afterAssetId === id ? 'after' : 'closeup';
    assets.push({
      id,
      sessionId: session.id,
      mimeType,
      blob,
      width: 0,
      height: 0,
      byteSize: blob.size,
      kind,
      createdAt: archive.exportedAt,
    });
  }
  if (missing.length > 0) {
    throw new Error(`Archive is missing ${missing.length} evidence image(s).`);
  }

  // Replace any existing session with the same id, then restore atomically.
  await deleteSession(session.id);
  const restored = await restoreSessionArchive(archive, assets);
  return {
    sessionId: restored.id,
    session: restored,
    assetCount: assets.length,
    stepCount: archive.steps.length,
  };
}
