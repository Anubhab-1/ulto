/** Binary blob helpers: image compression, dimension probes, object URL cache. */
import { uuid } from './mathUtils';

export const MAX_STILL_EDGE = 1280;
export const MAX_AI_EDGE = 1024;
export const STILL_JPEG_QUALITY = 0.85;
export const AI_JPEG_QUALITY = 0.8;

export function isBlob(value: unknown): value is Blob {
  return typeof Blob !== 'undefined' && value instanceof Blob;
}

interface DecodedBitmap {
  width: number;
  height: number;
  source: CanvasImageSource;
  release: () => void;
}

async function decodeImage(blob: Blob): Promise<DecodedBitmap> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    return { width: bitmap.width, height: bitmap.height, source: bitmap, release: () => bitmap.close() };
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Unable to decode image'));
      el.src = url;
    });
    return {
      width: img.naturalWidth,
      height: img.naturalHeight,
      source: img,
      release: () => URL.revokeObjectURL(url),
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

function drawToCanvas(source: CanvasImageSource, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is not available');
  ctx.drawImage(source, 0, 0, width, height);
  return canvas;
}

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Canvas encoding failed'));
      },
      'image/jpeg',
      quality,
    );
  });
}

export interface CompressedImage {
  blob: Blob;
  width: number;
  height: number;
}

/** Resize (longest edge <= maxEdge) and re-encode to JPEG. */
export async function compressImageToJpeg(blob: Blob, maxEdge = MAX_STILL_EDGE, quality = STILL_JPEG_QUALITY): Promise<CompressedImage> {
  const decoded = await decodeImage(blob);
  try {
    const longest = Math.max(decoded.width, decoded.height);
    const scale = longest > maxEdge ? maxEdge / longest : 1;
    const width = Math.max(1, Math.round(decoded.width * scale));
    const height = Math.max(1, Math.round(decoded.height * scale));
    const canvas = drawToCanvas(decoded.source, width, height);
    const out = await canvasToBlob(canvas, quality);
    return { blob: out, width, height };
  } finally {
    decoded.release();
  }
}

export async function getImageDimensions(blob: Blob): Promise<{ width: number; height: number }> {
  const decoded = await decodeImage(blob);
  const { width, height } = decoded;
  decoded.release();
  return { width, height };
}

/** Extract a single full-resolution still from a video element as a JPEG blob. */
export async function captureVideoFrame(video: HTMLVideoElement, quality = STILL_JPEG_QUALITY): Promise<CompressedImage> {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) throw new Error('Video stream has no frame yet');
  const longest = Math.max(vw, vh);
  const scale = longest > MAX_STILL_EDGE ? MAX_STILL_EDGE / longest : 1;
  const width = Math.max(1, Math.round(vw * scale));
  const height = Math.max(1, Math.round(vh * scale));
  const canvas = drawToCanvas(video, width, height);
  const out = await canvasToBlob(canvas, quality);
  return { blob: out, width, height };
}

/** Read a Blob as a data URL (used only for embedding images inside the PDF document). */
export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Could not read image for PDF export'));
    reader.readAsDataURL(blob);
  });
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const [meta, payload = ''] = dataUrl.split(',');
  const mimeMatch = /data:([^;]+)/.exec(meta ?? '');
  const mime = mimeMatch?.[1] ?? 'image/jpeg';
  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export function base64ToBlob(base64: string, mime = 'image/jpeg'): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/**
 * Turn a source rectangle from the video element into a plain canvas for
 * preview/export, cropped to the calibrated ROI.
 */
export function cropVideoFrame(video: HTMLVideoElement, roi: { x: number; y: number; width: number; height: number }): HTMLCanvasElement {
  const vw = video.videoWidth || 1280;
  const vh = video.videoHeight || 720;
  const sx = Math.round(roi.x * vw);
  const sy = Math.round(roi.y * vh);
  const sw = Math.max(1, Math.round(roi.width * vw));
  const sh = Math.max(1, Math.round(roi.height * vh));
  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext('2d');
  if (ctx) ctx.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);
  return canvas;
}

/** Cache of object URLs for evidence blobs, keyed by asset id. */
const urlCache = new Map<string, string>();

export function getAssetObjectUrl(assetId: string, blob: Blob): string {
  const existing = urlCache.get(assetId);
  if (existing) return existing;
  const url = URL.createObjectURL(blob);
  urlCache.set(assetId, url);
  return url;
}

export function releaseAssetObjectUrl(assetId: string): void {
  const url = urlCache.get(assetId);
  if (url) {
    URL.revokeObjectURL(url);
    urlCache.delete(assetId);
  }
}

export function clearAssetObjectUrls(): void {
  for (const url of urlCache.values()) URL.revokeObjectURL(url);
  urlCache.clear();
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function newRequestId(): string {
  return uuid();
}
