import { describe, expect, it } from 'vitest';
import {
  FRAME_HEIGHT,
  FRAME_WIDTH,
  PIXEL_COUNT,
  computeFrameMetrics,
  computeMetricsFromRgba,
  meanAbsDiff,
  normalizeLuminanceFromRgba,
} from '../src/capture/frameDiffEngine';

/** Build a synthetic RGBA 160x120 buffer from a luminance function. */
function makeRgba(luma: (x: number, y: number) => number, brightness = 0): Uint8ClampedArray {
  const data = new Uint8ClampedArray(PIXEL_COUNT * 4);
  for (let y = 0; y < FRAME_HEIGHT; y += 1) {
    for (let x = 0; x < FRAME_WIDTH; x += 1) {
      const v = Math.max(0, Math.min(255, luma(x, y) + brightness));
      const o = (y * FRAME_WIDTH + x) * 4;
      data[o] = v;
      data[o + 1] = v;
      data[o + 2] = v;
      data[o + 3] = 255;
    }
  }
  return data;
}

const workbench = (x: number, y: number): number => (x > 40 && x < 110 && y > 30 && y < 80 ? 70 : 190);
// A part is removed: the region now holds bright and dark hardware (mean stays close, structure changes).
const workbenchChanged = (x: number, y: number): number =>
  x > 35 && x < 125 && y > 25 && y < 85 ? (x < 80 ? 235 : 20) : 190;

describe('frameDiffEngine', () => {
  it('uses a fixed 160x120 analysis grid', () => {
    expect(FRAME_WIDTH).toBe(160);
    expect(FRAME_HEIGHT).toBe(120);
    expect(PIXEL_COUNT).toBe(19200);
  });

  it('computes grayscale luminance with ITU-R BT.601 weights', () => {
    const data = new Uint8ClampedArray(4);
    data[0] = 255; // pure red
    const { mean } = normalizeLuminanceFromRgba(data, 1);
    expect(mean).toBeCloseTo(0.299 * 255, 3);

    const green = new Uint8ClampedArray(4);
    green[1] = 255;
    expect(normalizeLuminanceFromRgba(green, 1).mean).toBeCloseTo(0.587 * 255, 3);

    const blue = new Uint8ClampedArray(4);
    blue[2] = 255;
    expect(normalizeLuminanceFromRgba(blue, 1).mean).toBeCloseTo(0.114 * 255, 3);
  });

  it('normalizes around 128 so a global brightness change is removed', () => {
    const base = makeRgba(workbench, 0);
    const brighter = makeRgba(workbench, 45);
    const a = normalizeLuminanceFromRgba(base);
    const b = normalizeLuminanceFromRgba(brighter);
    expect(b.mean - a.mean).toBeCloseTo(45, 3);
    // Zero-mean normalization makes the images identical apart from clipping.
    expect(meanAbsDiff(a.normalized, b.normalized)).toBeLessThan(0.5);
  });

  it('reports zero activity and zero ROI change for identical frames', () => {
    const frame = makeRgba(workbench);
    const baseline = normalizeLuminanceFromRgba(frame);
    const metrics = computeFrameMetrics(baseline.normalized, baseline.normalized, baseline.normalized, baseline.mean, baseline.mean);
    expect(metrics.activityScore).toBe(0);
    expect(metrics.roiChangeScore).toBe(0);
    expect(metrics.lightingShiftScore).toBe(0);
  });

  it('separates a lighting flicker from a structural change', () => {
    const baseline = makeRgba(workbench);
    const flicker = makeRgba(workbench, 30);
    const flickerMetrics = computeMetricsFromRgba(baseline, flicker, baseline);
    expect(flickerMetrics.lightingShiftScore).toBeCloseTo(30, 0);
    expect(flickerMetrics.lightingShiftScore).toBeGreaterThan(25); // lighting reject threshold
    expect(flickerMetrics.roiChangeScore).toBeLessThan(12); // not a structural change
    expect(flickerMetrics.activityScore).toBeLessThan(18); // not motion

    const changed = makeRgba(workbenchChanged);
    const changedMetrics = computeMetricsFromRgba(baseline, changed, baseline);
    expect(changedMetrics.roiChangeScore).toBeGreaterThan(12); // structural change
    expect(changedMetrics.activityScore).toBeGreaterThan(18); // motion
    expect(changedMetrics.lightingShiftScore).toBeLessThan(25);
  });

  it('reports activity between consecutive frames while a hand moves', () => {
    const baseline = makeRgba(workbench);
    const handLeft = makeRgba((x, y) => (x > 20 && x < 50 && y > 40 && y < 90 ? 30 : workbench(x, y)));
    const handRight = makeRgba((x, y) => (x > 90 && x < 120 && y > 40 && y < 90 ? 30 : workbench(x, y)));
    const handLeftNorm = normalizeLuminanceFromRgba(handLeft);
    const handRightNorm = normalizeLuminanceFromRgba(handRight);
    const baseNorm = normalizeLuminanceFromRgba(baseline);

    const moving = computeFrameMetrics(handLeftNorm.normalized, handRightNorm.normalized, baseNorm.normalized, handLeftNorm.mean, handRightNorm.mean);
    expect(moving.activityScore).toBeGreaterThan(18);

    // Hand leaves: ROI change against the baseline is back to zero.
    const settled = computeFrameMetrics(handRightNorm.normalized, baseNorm.normalized, baseNorm.normalized, handRightNorm.mean, baseNorm.mean);
    expect(settled.roiChangeScore).toBe(0);
    expect(settled.lightingShiftScore).toBeLessThan(25);
  });
});
