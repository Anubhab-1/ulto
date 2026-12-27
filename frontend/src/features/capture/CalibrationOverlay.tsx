import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { NormalizedROI } from '../../types/models';
import { clamp } from '../../utils/mathUtils';

type Corner = 'nw' | 'ne' | 'sw' | 'se';

interface CalibrationOverlayProps {
  roi: NormalizedROI;
  onChange: (roi: NormalizedROI) => void;
}

const MIN_SIZE = 0.12;
const HANDLE_PX = 30;

interface DragState {
  corner: Corner;
  pointerId: number;
}

/** Draggable 4-corner ROI box isolating the mechanical work surface. */
export function CalibrationOverlay({ roi, onChange }: CalibrationOverlayProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);

  const applyPointer = (corner: Corner, clientX: number, clientY: number): void => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;
    const nx = clamp((clientX - rect.left) / rect.width, 0, 1);
    const ny = clamp((clientY - rect.top) / rect.height, 0, 1);

    let left = roi.x;
    let top = roi.y;
    let right = roi.x + roi.width;
    let bottom = roi.y + roi.height;

    if (corner === 'nw' || corner === 'sw') left = clamp(nx, 0, right - MIN_SIZE);
    if (corner === 'ne' || corner === 'se') right = clamp(nx, left + MIN_SIZE, 1);
    if (corner === 'nw' || corner === 'ne') top = clamp(ny, 0, bottom - MIN_SIZE);
    if (corner === 'sw' || corner === 'se') bottom = clamp(ny, top + MIN_SIZE, 1);

    onChange({
      x: Number(left.toFixed(4)),
      y: Number(top.toFixed(4)),
      width: Number((right - left).toFixed(4)),
      height: Number((bottom - top).toFixed(4)),
    });
  };

  const onHandleDown = (corner: Corner) => (event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ corner, pointerId: event.pointerId });
  };

  const onHandleMove = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    applyPointer(drag.corner, event.clientX, event.clientY);
  };

  const onHandleUp = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    if (drag && drag.pointerId === event.pointerId) setDrag(null);
  };

  const left = roi.x * 100;
  const top = roi.y * 100;
  const width = roi.width * 100;
  const height = roi.height * 100;

  const handles: { corner: Corner; style: React.CSSProperties; cursor: string; label: string }[] = [
    { corner: 'nw', style: { left: `${left}%`, top: `${top}%` }, cursor: 'nwse-resize', label: 'Top-left corner' },
    { corner: 'ne', style: { left: `${left + width}%`, top: `${top}%` }, cursor: 'nesw-resize', label: 'Top-right corner' },
    { corner: 'sw', style: { left: `${left}%`, top: `${top + height}%` }, cursor: 'nesw-resize', label: 'Bottom-left corner' },
    { corner: 'se', style: { left: `${left + width}%`, top: `${top + height}%` }, cursor: 'nwse-resize', label: 'Bottom-right corner' },
  ];

  return (
    <div ref={containerRef} className="absolute inset-0 z-10 touch-none select-none" data-testid="calibration-overlay">
      {/* Dimmed mask outside the ROI */}
      <div className="absolute inset-x-0 top-0 bg-ink/60" style={{ height: `${top}%` }} />
      <div className="absolute inset-x-0 bg-ink/60" style={{ top: `${top + height}%`, bottom: 0 }} />
      <div className="absolute bg-ink/60" style={{ top: `${top}%`, height: `${height}%`, left: 0, width: `${left}%` }} />
      <div
        className="absolute bg-ink/60"
        style={{ top: `${top}%`, height: `${height}%`, left: `${left + width}%`, right: 0 }}
      />

      {/* ROI frame */}
      <div
        className="absolute rounded-md border-2 border-accent shadow-[0_0_0_1px_rgba(0,0,0,0.35)]"
        style={{ left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%` }}
      >
        <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
          {Array.from({ length: 9 }).map((_, i) => (
            <div key={i} className="border border-white/15" />
          ))}
        </div>
        <span className="pointer-events-none absolute top-1.5 left-1/2 -translate-x-1/2 rounded bg-accent px-2 py-0.5 text-[10px] font-bold tracking-wider text-white uppercase">
          Work area (ROI)
        </span>
      </div>

      {handles.map((handle) => (
        <button
          key={handle.corner}
          type="button"
          aria-label={handle.label}
          className="absolute z-20 flex items-center justify-center rounded-full border-4 border-white bg-accent shadow-lg active:scale-110"
          style={{
            ...handle.style,
            width: HANDLE_PX,
            height: HANDLE_PX,
            marginLeft: -HANDLE_PX / 2,
            marginTop: -HANDLE_PX / 2,
            cursor: handle.cursor,
            touchAction: 'none',
          }}
          onPointerDown={onHandleDown(handle.corner)}
          onPointerMove={onHandleMove}
          onPointerUp={onHandleUp}
          onPointerCancel={onHandleUp}
        >
          <span className="h-2 w-2 rounded-full bg-white" />
        </button>
      ))}

      <p className="pointer-events-none absolute bottom-3 left-1/2 max-w-[92%] -translate-x-1/2 rounded-lg bg-ink/80 px-3 py-1.5 text-center text-xs font-medium text-white">
        Drag the 4 corners to cover only the mechanical work surface. Keep hands, faces and documents outside the box.
      </p>
    </div>
  );
}
