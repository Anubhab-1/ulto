import { useState } from 'react';
import type { Step } from '../../types/models';
import { Modal } from '../common/Modal';
import { useAssetUrl } from '../common/EvidenceImage';
import { stepTitle } from '../common/stepMeta';

interface StepComparisonSliderProps {
  step: Step;
  onClose: () => void;
}

/** Before/after split-slider comparison modal. */
export function StepComparisonSlider({ step, onClose }: StepComparisonSliderProps) {
  const [split, setSplit] = useState(50);
  const beforeUrl = useAssetUrl(step.beforeAssetId);
  const afterUrl = useAssetUrl(step.afterAssetId);

  return (
    <Modal
      title={`Compare · Step ${step.sequence}`}
      subtitle={stepTitle(step)}
      onClose={onClose}
      size="xl"
      footer={
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-muted">Split</span>
          <input
            type="range"
            min={0}
            max={100}
            value={split}
            onChange={(event) => setSplit(Number(event.target.value))}
            className="h-2 min-w-40 flex-1 accent-[#EB6534]"
            aria-label="Comparison split position"
          />
          <span className="mono w-10 text-right text-sm font-bold text-ink">{split}%</span>
          <div className="flex gap-1.5">
            <button type="button" className="btn-secondary min-h-10 px-3 text-xs" onClick={() => setSplit(100)}>
              Before only
            </button>
            <button type="button" className="btn-secondary min-h-10 px-3 text-xs" onClick={() => setSplit(50)}>
              Split
            </button>
            <button type="button" className="btn-secondary min-h-10 px-3 text-xs" onClick={() => setSplit(0)}>
              After only
            </button>
          </div>
        </div>
      }
    >
      <div className="relative aspect-video w-full touch-none overflow-hidden rounded-xl border border-line bg-ink select-none">
        {afterUrl ? (
          <img src={afterUrl} alt="After the step" className="absolute inset-0 h-full w-full object-contain" draggable={false} />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-white/60">Loading after image…</div>
        )}
        {beforeUrl ? (
          <img
            src={beforeUrl}
            alt="Before the step"
            className="absolute inset-0 h-full w-full object-contain"
            style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
            draggable={false}
          />
        ) : null}

        <span className="absolute bottom-2 left-2 rounded-md bg-ink/80 px-2 py-1 text-[11px] font-bold tracking-wide text-white uppercase">
          Before (left)
        </span>
        <span className="absolute right-2 bottom-2 rounded-md bg-ink/80 px-2 py-1 text-[11px] font-bold tracking-wide text-white uppercase">
          After (right)
        </span>

        <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.4)]" style={{ left: `${split}%` }}>
          <button
            type="button"
            className="pointer-events-auto absolute top-1/2 left-1/2 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-accent text-xs font-bold text-white shadow-lg"
            aria-label="Drag comparison split"
            onPointerDown={(event) => {
              const container = event.currentTarget.closest('.relative') as HTMLElement | null;
              if (!container) return;
              const rect = container.getBoundingClientRect();
              event.currentTarget.setPointerCapture(event.pointerId);
              const move = (e: PointerEvent): void => {
                const pct = ((e.clientX - rect.left) / rect.width) * 100;
                setSplit(Math.round(Math.min(100, Math.max(0, pct))));
              };
              const up = (): void => {
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', up);
              };
              window.addEventListener('pointermove', move);
              window.addEventListener('pointerup', up);
            }}
          >
            ↔
          </button>
        </div>
      </div>
    </Modal>
  );
}
