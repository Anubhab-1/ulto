/**
 * Camera initialisation protocol + demo camera source (Section 6, Mode A).
 */

export type CameraErrorCode =
  | 'insecure_context'
  | 'permission_denied'
  | 'no_camera'
  | 'camera_busy'
  | 'unsupported'
  | 'unknown';

export class CameraServiceError extends Error {
  readonly code: CameraErrorCode;
  readonly recovery: string;

  constructor(code: CameraErrorCode, message: string, recovery: string) {
    super(message);
    this.name = 'CameraServiceError';
    this.code = code;
    this.recovery = recovery;
  }
}

export type CameraSourceKind = 'camera' | 'demo';

export interface ActiveCameraSource {
  kind: CameraSourceKind;
  stream: MediaStream;
  stop: () => void;
}

export const REAR_CAMERA_CONSTRAINTS: MediaStreamConstraints = {
  video: {
    facingMode: { ideal: 'environment' },
    width: { ideal: 1280 },
    height: { ideal: 720 },
    frameRate: { ideal: 30, max: 30 },
  },
  audio: false,
};

export function isSecureCameraContext(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.isSecureContext) return true;
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

export function mapCameraError(error: unknown): CameraServiceError {
  if (error instanceof CameraServiceError) return error;
  const name = error instanceof Error ? error.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return new CameraServiceError(
        'permission_denied',
        'Camera permission was denied.',
        'Allow camera access in the browser address bar and reload this page, or use Demo Mode.',
      );
    case 'NotFoundError':
    case 'OverconstrainedError':
      return new CameraServiceError(
        'no_camera',
        'No rear camera was found on this device.',
        'Connect a camera, or switch on Demo Mode to practise without a physical camera.',
      );
    case 'NotReadableError':
    case 'AbortError':
      return new CameraServiceError(
        'camera_busy',
        'The camera is locked by another application.',
        'Close the other app that uses the camera, then try again.',
      );
    default:
      return new CameraServiceError(
        'unknown',
        error instanceof Error && error.message ? error.message : 'The camera could not be started.',
        'Reload the page and try again, or use Demo Mode.',
      );
  }
}

async function attachStream(video: HTMLVideoElement, stream: MediaStream): Promise<void> {
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.setAttribute('muted', '');
  await video.play().catch(() => {
    // Some browsers reject play() until user gesture; the stream stays attached.
  });
}

/** Start the live 720p rear camera. Throws CameraServiceError with recovery hints. */
export async function startCameraStream(video: HTMLVideoElement): Promise<ActiveCameraSource> {
  if (!isSecureCameraContext()) {
    throw new CameraServiceError(
      'insecure_context',
      'The camera needs HTTPS or localhost.',
      'Open this page over HTTPS (or http://localhost) to use the live camera, or use Demo Mode.',
    );
  }
  if (typeof navigator === 'undefined' || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new CameraServiceError(
      'unsupported',
      'This browser does not support camera capture.',
      'Use a current version of Chrome, Edge, Firefox or Safari, or use Demo Mode.',
    );
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia(REAR_CAMERA_CONSTRAINTS);
    await attachStream(video, stream);
    return {
      kind: 'camera',
      stream,
      stop: () => {
        for (const track of stream.getTracks()) track.stop();
        if (video.srcObject === stream) video.srcObject = null;
      },
    };
  } catch (error) {
    throw mapCameraError(error);
  }
}

// ---------------------------------------------------------------------------
// Demo Mode: animated workbench canvas stream (no physical camera required)
// ---------------------------------------------------------------------------

const DEMO_WIDTH = 960;
const DEMO_HEIGHT = 540;

interface DemoStage {
  untilMs: number;
  stage: 0 | 1 | 2 | 3;
  hand: boolean;
}

/** Scripted teardown: unscrew 4 screws -> lift cover -> detach ribbon cable. */
const DEMO_TIMELINE: DemoStage[] = [
  { untilMs: 4000, stage: 0, hand: false },
  { untilMs: 7500, stage: 0, hand: true },
  { untilMs: 9000, stage: 1, hand: false },
  { untilMs: 12500, stage: 1, hand: true },
  { untilMs: 14000, stage: 2, hand: false },
  { untilMs: 17500, stage: 2, hand: true },
  { untilMs: 19000, stage: 3, hand: false },
  { untilMs: 24000, stage: 3, hand: false },
];

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawDemoFrame(ctx: CanvasRenderingContext2D, elapsedMs: number): void {
  const W = DEMO_WIDTH;
  const H = DEMO_HEIGHT;

  // Workbench mat
  ctx.fillStyle = '#d9d4c7';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#c4bda9';
  ctx.lineWidth = 2;
  for (let x = 0; x < W; x += 60) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
    ctx.stroke();
  }
  for (let y = 0; y < H; y += 60) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }

  const script = DEMO_TIMELINE[DEMO_TIMELINE.length - 1]!;
  const total = script.untilMs;
  const cycle = elapsedMs % total;
  let current: DemoStage = DEMO_TIMELINE[0]!;
  for (const entry of DEMO_TIMELINE) {
    if (cycle < entry.untilMs) {
      current = entry;
      break;
    }
  }
  const stage = current.stage;

  const kx = 210;
  const ky = 150;
  const kw = 540;
  const kh = 250;

  // Chassis
  ctx.fillStyle = '#2b2f36';
  roundedRect(ctx, kx, ky, kw, kh, 18);
  ctx.fill();
  ctx.fillStyle = '#3a4048';
  roundedRect(ctx, kx + 14, ky + 14, kw - 28, kh - 28, 12);
  ctx.fill();

  // Screw positions
  const screws: [number, number][] = [
    [kx + 30, ky + 30],
    [kx + kw - 30, ky + 30],
    [kx + 30, ky + kh - 30],
    [kx + kw - 30, ky + kh - 30],
  ];

  if (stage === 0) {
    // Cover plate with keys
    ctx.fillStyle = '#e8e4da';
    roundedRect(ctx, kx + 24, ky + 24, kw - 48, kh - 48, 10);
    ctx.fill();
    ctx.fillStyle = '#2f333a';
    for (let row = 0; row < 4; row += 1) {
      for (let col = 0; col < 13; col += 1) {
        const keyW = 28;
        const keyH = 28;
        const gap = 8;
        const x = kx + 46 + col * (keyW + gap);
        const y = ky + 46 + row * (keyH + gap) + (row === 3 ? 8 : 0);
        ctx.fillStyle = col % 5 === 4 ? '#4a505a' : '#23272d';
        roundedRect(ctx, x, y, keyW, keyH, 5);
        ctx.fill();
      }
    }
    // Screws present
    for (const [sx, sy] of screws) {
      ctx.fillStyle = '#12151a';
      ctx.beginPath();
      ctx.arc(sx, sy, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#aab0b8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sx - 5, sy - 5);
      ctx.lineTo(sx + 5, sy + 5);
      ctx.moveTo(sx + 5, sy - 5);
      ctx.lineTo(sx - 5, sy + 5);
      ctx.stroke();
    }
  } else {
    // Cover removed: exposed PCB
    ctx.fillStyle = '#1f7a4c';
    roundedRect(ctx, kx + 30, ky + 30, kw - 60, kh - 60, 8);
    ctx.fill();
    ctx.fillStyle = '#15181c';
    roundedRect(ctx, kx + 96, ky + 72, 120, 70, 6);
    ctx.fill();
    roundedRect(ctx, kx + 280, ky + 80, 150, 50, 6);
    ctx.fill();
    ctx.fillStyle = '#c9a227';
    for (let i = 0; i < 9; i += 1) {
      ctx.fillRect(kx + 96 + i * 22, ky + 196, 10, 26);
    }
    // Screw holes (empty)
    for (const [sx, sy] of screws) {
      ctx.fillStyle = '#0e1013';
      ctx.beginPath();
      ctx.arc(sx, sy, 9, 0, Math.PI * 2);
      ctx.fill();
    }
    // Ribbon cable: attached at stage 2, detached and folded at stage 3
    ctx.strokeStyle = '#e4dde0';
    ctx.lineWidth = 22;
    if (stage < 3) {
      ctx.beginPath();
      ctx.moveTo(kx + 216, ky + 150);
      ctx.lineTo(kx + 330, ky + 110);
      ctx.lineTo(kx + 450, ky + 190);
      ctx.stroke();
      ctx.fillStyle = '#0e1013';
      ctx.fillRect(kx + 324, ky + 96, 28, 22);
    } else {
      ctx.beginPath();
      ctx.moveTo(kx + 330, ky + 110);
      ctx.lineTo(kx + 410, ky + 180);
      ctx.lineTo(kx + 500, ky + 214);
      ctx.lineTo(kx + 540, ky + 250);
      ctx.stroke();
      ctx.fillStyle = '#0e1013';
      ctx.fillRect(kx + 324, ky + 96, 28, 22);
    }
  }

  // Hand + screwdriver inside the ROI while the operator works
  if (current.hand) {
    const t = elapsedMs / 1000;
    const phase = (cycle % 2700) / 2700;
    const target = stage === 1 ? screws[Math.min(3, Math.floor(phase * 4))]! : [kx + 330, ky + 120] as [number, number];
    const cx = target[0] + Math.sin(t * 6.5) * 46;
    const cy = target[1] + Math.cos(t * 5.2) * 34 + 20;

    ctx.save();
    // Tool
    ctx.strokeStyle = '#d8a11c';
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + 70, cy - 110);
    ctx.stroke();
    ctx.strokeStyle = '#8b9097';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx - 16, cy + 26);
    ctx.stroke();
    // Glove / hand mass
    ctx.fillStyle = 'rgba(34, 52, 86, 0.96)';
    ctx.beginPath();
    ctx.ellipse(cx + 96, cy - 132, 92, 58, -0.9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(52, 76, 120, 0.96)';
    ctx.beginPath();
    ctx.ellipse(cx + 168, cy - 196, 78, 46, -0.9, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

/**
 * Create a synthetic camera stream from an animated canvas so the whole
 * pipeline (video -> canvas -> state machine) can run without hardware.
 */
export async function startDemoStream(video: HTMLVideoElement): Promise<ActiveCameraSource> {
  const canvas = document.createElement('canvas');
  canvas.width = DEMO_WIDTH;
  canvas.height = DEMO_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new CameraServiceError('unsupported', 'Canvas 2D is not available for Demo Mode.', 'Use a current browser.');
  }
  const startedAt = performance.now();
  const draw = (): void => {
    drawDemoFrame(ctx, performance.now() - startedAt);
  };
  draw();

  let stream: MediaStream;
  const capture = (canvas as HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream }).captureStream;
  if (typeof capture === 'function') {
    stream = capture.call(canvas, 15);
  } else {
    throw new CameraServiceError('unsupported', 'This browser cannot stream canvas frames for Demo Mode.', 'Use a current browser.');
  }

  const timer = window.setInterval(draw, 66);
  await attachStream(video, stream);

  return {
    kind: 'demo',
    stream,
    stop: () => {
      window.clearInterval(timer);
      for (const track of stream.getTracks()) track.stop();
      if (video.srcObject === stream) video.srcObject = null;
    },
  };
}
