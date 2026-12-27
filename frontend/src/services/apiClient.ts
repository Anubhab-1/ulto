/**
 * Client for the FastAPI proxy. The Gemini API key never exists in this bundle.
 */
import type { AIStepAnalysis } from '../types/models';
import { AI_JPEG_QUALITY, MAX_AI_EDGE, compressImageToJpeg } from '../utils/blobUtils';

const API_BASE = ((import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '').replace(/\/+$/, '');
const ANALYZE_TIMEOUT_MS = 25_000;
const VIDEO_TIMEOUT_MS = 240_000;

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

async function readErrorDetail(response: Response): Promise<string> {
  try {
    const data: unknown = await response.json();
    if (data && typeof data === 'object' && 'detail' in data) {
      const detail = (data as { detail: unknown }).detail;
      if (typeof detail === 'string') return detail;
      return JSON.stringify(detail);
    }
  } catch {
    // ignore non-JSON error bodies
  }
  return `${response.status} ${response.statusText}`;
}

async function fetchWithTimeout(input: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiError(0, 'The backend did not answer in time.');
    }
    throw new ApiError(0, 'The backend is not reachable. AI suggestions are unavailable offline.');
  } finally {
    window.clearTimeout(timer);
  }
}

export interface AnalyzePairInput {
  beforeBlob: Blob;
  afterBlob: Blob;
  objectLabel: string;
  stepNumber: number;
  previousStepsSummary: string;
}

/** POST /api/v1/analyze-pair with compressed still pair (max 1024px, JPEG q80, <= 2MB). */
export async function analyzePair(input: AnalyzePairInput): Promise<AIStepAnalysis> {
  const [before, after] = await Promise.all([
    compressImageToJpeg(input.beforeBlob, MAX_AI_EDGE, AI_JPEG_QUALITY),
    compressImageToJpeg(input.afterBlob, MAX_AI_EDGE, AI_JPEG_QUALITY),
  ]);

  const form = new FormData();
  form.append('before_image', before.blob, 'before.jpg');
  form.append('after_image', after.blob, 'after.jpg');
  form.append('object_label', input.objectLabel);
  form.append('step_number', String(Math.max(1, Math.trunc(input.stepNumber))));
  form.append('previous_steps_summary', input.previousStepsSummary.slice(0, 600));

  const response = await fetchWithTimeout(
    apiUrl('/api/v1/analyze-pair'),
    { method: 'POST', body: form },
    ANALYZE_TIMEOUT_MS,
  );
  if (!response.ok) {
    throw new ApiError(response.status, await readErrorDetail(response));
  }
  return (await response.json()) as AIStepAnalysis;
}

export interface BackendHealth {
  status: string;
  use_mock_ai: boolean;
  gemini_configured: boolean;
  model: string;
}

export async function checkBackendHealth(): Promise<BackendHealth | null> {
  try {
    const response = await fetchWithTimeout(apiUrl('/health'), { method: 'GET' }, 4000);
    if (!response.ok) return null;
    return (await response.json()) as BackendHealth;
  } catch {
    return null;
  }
}

export interface VideoKeyframePair {
  before_index: number;
  after_index: number;
  before_timestamp: number;
  after_timestamp: number;
  before_image_base64: string;
  after_image_base64: string;
  mime_type: string;
  change_score: number;
}

export interface VideoExtractionResult {
  source_filename: string;
  fps: number;
  duration_seconds: number;
  total_frames: number;
  sampled_frames: number;
  keyframes: VideoKeyframePair[];
  message: string | null;
}

/** POST /api/v1/video/extract-steps with an MP4/WebM teardown video. */
export async function extractVideoSteps(file: File, objectLabel: string): Promise<VideoExtractionResult> {
  const form = new FormData();
  form.append('file', file, file.name || 'teardown.mp4');
  form.append('object_label', objectLabel);

  const response = await fetchWithTimeout(
    apiUrl('/api/v1/video/extract-steps'),
    { method: 'POST', body: form },
    VIDEO_TIMEOUT_MS,
  );
  if (!response.ok) {
    throw new ApiError(response.status, await readErrorDetail(response));
  }
  return (await response.json()) as VideoExtractionResult;
}
