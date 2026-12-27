/**
 * Mode B hydration: turn extracted video keyframe pairs into a standard
 * editable local session (assets + candidate steps + AI suggestions).
 */
import { db } from '../../db/db';
import { addEvidenceAsset, appendStep, attachAiSuggestion, listSteps, updateSession } from '../../db/repositories';
import { analyzePair, extractVideoSteps } from '../../services/apiClient';
import type { Session } from '../../types/models';
import { base64ToBlob, getImageDimensions } from '../../utils/blobUtils';
import { previousStepsSummaryFrom } from '../common/stepMeta';

export interface VideoHydrationResult {
  stepCount: number;
  analysedCount: number;
  message: string | null;
}

async function dimensionsOf(blob: Blob): Promise<{ width: number; height: number }> {
  try {
    return await getImageDimensions(blob);
  } catch {
    return { width: 0, height: 0 };
  }
}

export async function hydrateVideoSession(
  session: Session,
  file: File,
  onProgress?: (message: string) => void,
): Promise<VideoHydrationResult> {
  onProgress?.('Uploading video and extracting keyframes at 2 FPS…');
  const result = await extractVideoSteps(file, session.title);
  const keyframes = result.keyframes;

  let analysed = 0;
  let previousAfterAssetId: string | null = null;
  for (let i = 0; i < keyframes.length; i += 1) {
    const kf = keyframes[i];
    if (!kf) continue;
    onProgress?.(`Building step ${i + 1} of ${keyframes.length}…`);

    const afterBlob = base64ToBlob(kf.after_image_base64, kf.mime_type || 'image/jpeg');
    const afterDims = await dimensionsOf(afterBlob);

    // Reuse the previous step's after image as this step's before image when it matches.
    let beforeAssetId = previousAfterAssetId;
    let beforeBlob: Blob | null = null;
    if (!beforeAssetId) {
      const beforeRaw = base64ToBlob(kf.before_image_base64, kf.mime_type || 'image/jpeg');
      const beforeDims = await dimensionsOf(beforeRaw);
      const beforeAsset = await addEvidenceAsset({
        sessionId: session.id,
        blob: beforeRaw,
        width: beforeDims.width,
        height: beforeDims.height,
        kind: 'before',
      });
      beforeAssetId = beforeAsset.id;
      beforeBlob = beforeRaw;
    }
    if (!beforeBlob) {
      const asset = await db.evidence.get(beforeAssetId);
      beforeBlob = asset?.blob ?? null;
    }

    const afterAsset = await addEvidenceAsset({
      sessionId: session.id,
      blob: afterBlob,
      width: afterDims.width,
      height: afterDims.height,
      kind: 'after',
    });
    previousAfterAssetId = afterAsset.id;

    const step = await appendStep({
      sessionId: session.id,
      beforeAssetId,
      afterAssetId: afterAsset.id,
      triggerSource: 'video_keyframe',
      state: 'candidate',
      changeScore: kf.change_score,
    });

    if (beforeBlob) {
      onProgress?.(`Requesting AI suggestion for step ${i + 1} of ${keyframes.length}…`);
      try {
        const steps = await listSteps(session.id);
        const summary = previousStepsSummaryFrom(steps, step.sequence);
        const ai = await analyzePair({
          beforeBlob,
          afterBlob,
          objectLabel: session.title,
          stepNumber: step.sequence,
          previousStepsSummary: summary,
        });
        await attachAiSuggestion(step.id, ai);
        analysed += 1;
      } catch {
        // AI is advisory only; the candidate step stays for manual description.
      }
    }
  }

  await updateSession(session.id, { status: 'reviewing' });
  return { stepCount: keyframes.length, analysedCount: analysed, message: result.message };
}
