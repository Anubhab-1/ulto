/**
 * Optional, throttled (max 5 FPS) MediaPipe Hand Landmarker presence signal.
 * Never the primary trigger. Loaded lazily so the bundle stays light and the
 * app works offline when the model cannot be fetched.
 */
import type { HandLandmarker } from '@mediapipe/tasks-vision';
import type { NormalizedROI } from '../types/models';

const WASM_BASE = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm';
const DEFAULT_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const DETECT_INTERVAL_MS = 200; // 5 FPS maximum

export interface HandSignal {
  available: boolean;
  handsDetected: boolean;
  roiIntersect: boolean;
  lastError?: string;
}

interface Point {
  x: number;
  y: number;
}

/** Axis-aligned bounding box of normalized landmarks, in 0..1 coordinates. */
export function landmarksToBBox(landmarks: readonly Point[]): NormalizedROI | null {
  if (landmarks.length === 0) return null;
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  for (const p of landmarks) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { x: minX, y: minY, width: Math.max(0, maxX - minX), height: Math.max(0, maxY - minY) };
}

export function boxesIntersect(a: NormalizedROI, b: NormalizedROI): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

export class HandSignalDetector {
  private landmarker: HandLandmarker | null = null;
  private initializing = false;
  private available = false;
  private lastDetectAt = -Infinity;
  private lastResult: HandSignal = { available: false, handsDetected: false, roiIntersect: false };

  get isAvailable(): boolean {
    return this.available;
  }

  /** Load the WASM runtime and model. Safe to call repeatedly. */
  async init(modelUrl: string = DEFAULT_MODEL_URL): Promise<boolean> {
    if (this.available && this.landmarker) return true;
    if (this.initializing) return false;
    this.initializing = true;
    try {
      const vision = await import('@mediapipe/tasks-vision');
      const fileset = await vision.FilesetResolver.forVisionTasks(WASM_BASE);
      this.landmarker = await vision.HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: modelUrl, delegate: 'GPU' },
        runningMode: 'VIDEO',
        numHands: 1,
      });
      this.available = true;
      return true;
    } catch (error) {
      this.available = false;
      this.lastResult = {
        available: false,
        handsDetected: false,
        roiIntersect: false,
        lastError: error instanceof Error ? error.message : 'Hand Landmarker failed to load',
      };
      return false;
    } finally {
      this.initializing = false;
    }
  }

  /** Detect hands, throttled to 5 FPS. Returns the cached signal while throttled. */
  detect(video: HTMLVideoElement, roi: NormalizedROI, nowMs: number): HandSignal {
    if (!this.landmarker || !this.available) return this.lastResult;
    if (nowMs - this.lastDetectAt < DETECT_INTERVAL_MS) return this.lastResult;
    if (video.readyState < 2 || video.videoWidth === 0) return this.lastResult;
    this.lastDetectAt = nowMs;
    try {
      const result = this.landmarker.detectForVideo(video, nowMs);
      const hands = result.landmarks ?? [];
      let handsDetected = false;
      let roiIntersect = false;
      for (const hand of hands) {
        const bbox = landmarksToBBox(hand);
        if (!bbox) continue;
        handsDetected = true;
        if (boxesIntersect(bbox, roi)) roiIntersect = true;
      }
      this.lastResult = { available: true, handsDetected, roiIntersect };
    } catch (error) {
      this.lastResult = {
        available: true,
        handsDetected: false,
        roiIntersect: false,
        lastError: error instanceof Error ? error.message : 'detection error',
      };
    }
    return this.lastResult;
  }

  close(): void {
    try {
      this.landmarker?.close();
    } catch {
      // ignore close errors
    }
    this.landmarker = null;
    this.available = false;
  }
}
