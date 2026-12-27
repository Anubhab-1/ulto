import type { CaptureState } from '../../capture/captureStateMachine';

export interface HudSnapshot {
  state: CaptureState | 'OFF';
  reason: string;
  activityScore: number;
  stabilityScore: number;
  roiChangeScore: number;
  lightingShiftScore: number;
  fps: number;
  procMs: number;
  handDetected: boolean;
  handAvailable: boolean;
  voiceListening: boolean;
  voiceSupported: boolean;
}

export const INITIAL_HUD: HudSnapshot = {
  state: 'OFF',
  reason: 'Camera not started',
  activityScore: 0,
  stabilityScore: 0,
  roiChangeScore: 0,
  lightingShiftScore: 0,
  fps: 0,
  procMs: 0,
  handDetected: false,
  handAvailable: false,
  voiceListening: false,
  voiceSupported: false,
};

interface DebugHudOverlayProps {
  hud: HudSnapshot;
  visible: boolean;
}

function meterColor(value: number, limit: number): string {
  if (value > limit) return 'text-[#ff9b7a]';
  if (value > limit * 0.6) return 'text-[#f5cf73]';
  return 'text-[#8be3a8]';
}

export function DebugHudOverlay({ hud, visible }: DebugHudOverlayProps) {
  if (!visible) return null;
  const rows: { label: string; value: string; className?: string }[] = [
    { label: 'FPS', value: hud.fps > 0 ? hud.fps.toFixed(1) : '—' },
    { label: 'Canvas pass', value: `${hud.procMs.toFixed(2)} ms` },
    { label: 'State', value: hud.state, className: 'text-[#ffb18f] font-bold' },
    { label: 'activity', value: hud.activityScore.toFixed(2), className: meterColor(hud.activityScore, 18) },
    { label: 'stability σ', value: hud.stabilityScore.toFixed(2), className: meterColor(hud.stabilityScore, 4) },
    { label: 'roiChange', value: hud.roiChangeScore.toFixed(2), className: meterColor(hud.roiChangeScore, 12) },
    { label: 'lightingΔ', value: hud.lightingShiftScore.toFixed(2), className: meterColor(hud.lightingShiftScore, 25) },
    {
      label: 'Hands',
      value: hud.handAvailable ? `${hud.handDetected ? 'TRUE' : 'FALSE'} · ROI ${hud.handDetected ? 'YES' : 'NO'}` : 'disabled',
    },
    {
      label: 'Voice',
      value: hud.voiceSupported ? (hud.voiceListening ? 'LISTENING' : 'off') : 'unsupported',
    },
  ];

  return (
    <div className="pointer-events-none absolute top-2 left-2 z-20 w-[min(19rem,72%)] rounded-xl border border-white/15 bg-ink/85 px-3 py-2.5 font-mono text-[11px] leading-tight text-white/90 shadow-lg backdrop-blur-sm">
      <div className="mb-1.5 flex items-center justify-between text-[10px] font-bold tracking-[0.16em] text-white/60 uppercase">
        <span>Debug HUD · 160×120</span>
        <span className="mono">edge</span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5">
        {rows.map((row) => (
          <div key={row.label} className="contents">
            <dt className="text-white/55">{row.label}</dt>
            <dd className={`mono text-right ${row.className ?? ''}`}>{row.value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-1.5 border-t border-white/15 pt-1.5 text-[10px] leading-snug text-white/80">
        <span className="text-white/50">last: </span>
        {hud.reason}
      </p>
    </div>
  );
}
