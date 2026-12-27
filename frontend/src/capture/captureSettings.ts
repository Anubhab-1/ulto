/** Persisted capture thresholds (localStorage) shared by capture, HUD and settings. */
import { DEFAULT_CAPTURE_SETTINGS, type CaptureSettings } from '../types/models';
import type { StateMachineThresholds } from './captureStateMachine';

const STORAGE_KEY = 'ulto.captureSettings';
const CHANGE_EVENT = 'ulto:settings-changed';

function coerceNumber(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function sanitizeCaptureSettings(raw: unknown): CaptureSettings {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof CaptureSettings, unknown>>;
  return {
    motionThreshold: coerceNumber(src.motionThreshold, DEFAULT_CAPTURE_SETTINGS.motionThreshold, 4, 80),
    settlingMs: coerceNumber(src.settlingMs, DEFAULT_CAPTURE_SETTINGS.settlingMs, 300, 6000),
    changeThreshold: coerceNumber(src.changeThreshold, DEFAULT_CAPTURE_SETTINGS.changeThreshold, 2, 80),
    lightingRejectThreshold: coerceNumber(src.lightingRejectThreshold, DEFAULT_CAPTURE_SETTINGS.lightingRejectThreshold, 5, 120),
    enableHandLandmarker: src.enableHandLandmarker === true,
    enableVoiceTriggers: src.enableVoiceTriggers === true,
  };
}

export function loadCaptureSettings(): CaptureSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_CAPTURE_SETTINGS };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CAPTURE_SETTINGS };
    return sanitizeCaptureSettings(JSON.parse(raw) as unknown);
  } catch {
    return { ...DEFAULT_CAPTURE_SETTINGS };
  }
}

export function saveCaptureSettings(settings: CaptureSettings): CaptureSettings {
  const clean = sanitizeCaptureSettings(settings);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
    window.dispatchEvent(new CustomEvent<CaptureSettings>(CHANGE_EVENT, { detail: clean }));
  } catch {
    // storage may be unavailable in private mode — keep in-memory value
  }
  return clean;
}

export function resetCaptureSettings(): CaptureSettings {
  return saveCaptureSettings({ ...DEFAULT_CAPTURE_SETTINGS });
}

export function subscribeCaptureSettings(callback: (settings: CaptureSettings) => void): () => void {
  const onCustom = (event: Event): void => {
    const detail = (event as CustomEvent<CaptureSettings>).detail;
    callback(detail ? sanitizeCaptureSettings(detail) : loadCaptureSettings());
  };
  const onStorage = (event: StorageEvent): void => {
    if (event.key === STORAGE_KEY) callback(loadCaptureSettings());
  };
  window.addEventListener(CHANGE_EVENT, onCustom);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onCustom);
    window.removeEventListener('storage', onStorage);
  };
}

export function thresholdsFromSettings(settings: CaptureSettings): Partial<StateMachineThresholds> {
  return {
    motionThreshold: settings.motionThreshold,
    settlingMs: settings.settlingMs,
    changeThreshold: settings.changeThreshold,
    lightingRejectThreshold: settings.lightingRejectThreshold,
  };
}
