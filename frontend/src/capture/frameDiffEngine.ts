/**
 * Lightweight edge vision engine: 160x120 offscreen canvas + zero-mean
 * luminance difference. No OpenCV, no WASM vision models in this path.
 */
import type { NormalizedROI } from '../types/models';
import { clamp } from '../utils/mathUtils';

export const FRAME_WIDTH = 160;
export const FRAME_HEIGHT = 120;
export const PIXEL_COUNT = FRAME_WIDTH * FRAME_HEIGHT;
/** Maximum analysis rate: 10 FPS (100 ms). Keeps mid-range Android phones cool. */
export const ANALYSIS_INTERVAL_MS = 100;

export interface FrameMetrics {
  activityScore: number;
  lightingShiftScore: number;
  roiChangeScore: number;
  meanLuminance: number;
}

export interface NormalizedFrame {
  normalized: Uint8Array;
  mean: number;
}

/** Convert an RGBA pixel buffer (160x120) to zero-mean normalized 8-bit luminance. */
export function normalizeLuminanceFromRgba(rgba: ArrayLike<number>, pixelCount: number = PIXEL_COUNT): NormalizedFrame {
  const raw = new Float32Array(pixelCount);
  let sum = 0;
  for (let i = 0; i < pixelCount; i += 1) {
    const o = i * 4;
    const r = rgba[o] ?? 0;
    const g = rgba[o + 1] ?? 0;
    const b = rgba[o + 2] ?? 0;
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    raw[i] = y;
    sum += y;
  }
  const mean = pixelCount > 0 ? sum / pixelCount : 0;
  const normalized = new Uint8Array(pixelCount);
  for (let i = 0; i < pixelCount; i += 1) {
    normalized[i] = Math.round(clamp((raw[i] ?? 0) - mean + 128, 0, 255));
  }
  return { normalized, mean };
}

export function meanAbsDiff(a: Uint8Array, b: Uint8Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let sum = 0;
  for (let i = 0; i < len; i += 1) sum += Math.abs((a[i] ?? 0) - (b[i] ?? 0));
  return sum / len;
}

export function computeFrameMetrics(
  previous: Uint8Array,
  current: Uint8Array,
  baseline: Uint8Array,
  previousMean: number,
  currentMean: number,
): FrameMetrics {
  return {
    activityScore: meanAbsDiff(current, previous),
    lightingShiftScore: Math.abs(currentMean - previousMean),
    roiChangeScore: meanAbsDiff(current, baseline),
    meanLuminance: currentMean,
  };
}

/**
 * Pure helper usable without a canvas: metrics for frame t against t-1 and
 * against the pinned baseline, from three RGBA buffers.
 */
export function computeMetricsFromRgba(
  previousRgba: ArrayLike<number>,
  currentRgba: ArrayLike<number>,
  baselineRgba: ArrayLike<number>,
  pixelCount: number = PIXEL_COUNT,
): FrameMetrics {
  const prev = normalizeLuminanceFromRgba(previousRgba, pixelCount);
  const curr = normalizeLuminanceFromRgba(currentRgba, pixelCount);
  const base = normalizeLuminanceFromRgba(baselineRgba, pixelCount);
  return computeFrameMetrics(prev.normalized, curr.normalized, base.normalized, prev.mean, curr.mean);
}

export type FrameSource = HTMLVideoElement | HTMLCanvasElement | HTMLImageElement | ImageBitmap | OffscreenCanvas;

function sourceSize(source: FrameSource): { width: number; height: number } {
  if (typeof HTMLVideoElement !== 'undefined' && source instanceof HTMLVideoElement) {
    return { width: source.videoWidth, height: source.videoHeight };
  }
  if (typeof HTMLImageElement !== 'undefined' && source instanceof HTMLImageElement) {
    return { width: source.naturalWidth, height: source.naturalHeight };
  }
  if (typeof HTMLCanvasElement !== 'undefined' && source instanceof HTMLCanvasElement) {
    return { width: source.width, height: source.height };
  }
  const sized = source as { width?: number; height?: number };
  return { width: sized.width ?? 0, height: sized.height ?? 0 };
}

/**
 * Stateful engine: crops the calibrated ROI, downscales to 160x120 and
 * computes metrics, throttled to 10 FPS.
 */
export class FrameDiffEngine {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private previous: Uint8Array | null = null;
  private previousMean = 0;
  private baseline: Uint8Array | null = null;
  private lastFrame: Uint8Array | null = null;
  private lastMean = 0;
  private lastSampleAt = -Infinity;
  private readonly intervalMs: number;

  constructor(intervalMs = ANALYSIS_INTERVAL_MS) {
    this.intervalMs = intervalMs;
  }

  reset(): void {
    this.previous = null;
    this.previousMean = 0;
    this.baseline = null;
    this.lastFrame = null;
    this.lastSampleAt = -Infinity;
  }

  private ensureContext(): CanvasRenderingContext2D {
    if (!this.canvas) {
      this.canvas = document.createElement('canvas');
      this.canvas.width = FRAME_WIDTH;
      this.canvas.height = FRAME_HEIGHT;
      const ctx = this.canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('2D canvas context unavailable');
      this.ctx = ctx;
    }
    if (!this.ctx) throw new Error('2D canvas context unavailable');
    return this.ctx;
  }

  /** Draw the cropped ROI into the 160x120 buffer and normalize luminance. */
  extractNormalized(
    source: FrameSource,
    roi: NormalizedROI,
    dimensions?: { width: number; height: number },
  ): NormalizedFrame {
    const size = dimensions ?? sourceSize(source);
    const sw = size.width;
    const sh = size.height;
    if (sw < 2 || sh < 2) throw new Error('Frame source has no pixels yet');
    const sx = clamp(Math.round(roi.x * sw), 0, sw - 1);
    const sy = clamp(Math.round(roi.y * sh), 0, sh - 1);
    const rw = clamp(Math.round(roi.width * sw), 1, sw - sx);
    const rh = clamp(Math.round(roi.height * sh), 1, sh - sy);

    const ctx = this.ensureContext();
    ctx.drawImage(source as CanvasImageSource, sx, sy, rw, rh, 0, 0, FRAME_WIDTH, FRAME_HEIGHT);
    const imageData = ctx.getImageData(0, 0, FRAME_WIDTH, FRAME_HEIGHT);
    return normalizeLuminanceFromRgba(imageData.data, PIXEL_COUNT);
  }

  pinBaseline(frame: NormalizedFrame): void {
    this.baseline = frame.normalized;
    this.previous = frame.normalized;
    this.previousMean = frame.mean;
    this.lastFrame = frame.normalized;
  }

  get baselineFrame(): Uint8Array | null {
    return this.baseline;
  }

  get lastNormalizedFrame(): Uint8Array | null {
    return this.lastFrame;
  }

  /** Adopt the most recently processed frame as the new baseline/previous frame. */
  adoptLastAsBaseline(): boolean {
    if (!this.lastFrame) return false;
    this.baseline = this.lastFrame;
    this.previous = this.lastFrame;
    this.previousMean = this.lastMean;
    return true;
  }

  isThrottled(nowMs: number): boolean {
    return nowMs - this.lastSampleAt < this.intervalMs;
  }

  /**
   * Process one frame. Returns null while throttled or until a previous frame
   * exists. The baseline must be pinned with `pinBaseline` first.
   */
  processFrame(
    source: FrameSource,
    roi: NormalizedROI,
    nowMs: number,
    dimensions?: { width: number; height: number },
  ): FrameMetrics | null {
    if (this.isThrottled(nowMs)) return null;
    this.lastSampleAt = nowMs;

    const current = this.extractNormalized(source, roi, dimensions);
    this.lastFrame = current.normalized;
    this.lastMean = current.mean;

    if (!this.previous || !this.baseline) {
      this.previous = current.normalized;
      this.previousMean = current.mean;
      this.baseline = this.baseline ?? current.normalized;
      return null;
    }

    const metrics = computeFrameMetrics(this.previous, current.normalized, this.baseline, this.previousMean, current.mean);
    this.previous = current.normalized;
    this.previousMean = current.mean;
    return metrics;
  }
}
