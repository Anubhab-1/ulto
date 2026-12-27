import type { ReactNode, RefObject } from 'react';
import type { CameraSourceKind } from '../../capture/cameraService';

interface CameraViewportProps {
  videoRef: RefObject<HTMLVideoElement | null>;
  sourceKind: CameraSourceKind | null;
  children?: ReactNode;
}

/** 16:9 camera surface with overlays (ROI calibration, HUD, status pill). */
export function CameraViewport({ videoRef, sourceKind, children }: CameraViewportProps) {
  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-2xl border border-line bg-ink shadow-sm">
      <video
        ref={videoRef}
        className={`absolute inset-0 h-full w-full object-cover ${sourceKind === 'demo' ? '' : ''}`}
        playsInline
        muted
        autoPlay
        aria-label="Camera preview of the work area"
      />
      {children}
    </div>
  );
}
