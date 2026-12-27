import { useEffect, useState } from 'react';
import { db } from '../../db/db';
import { getAssetObjectUrl } from '../../utils/blobUtils';

const urlPromises = new Map<string, Promise<string | null>>();

/** Resolve (and cache) an object URL for an evidence asset id stored in IndexedDB. */
export function loadAssetUrl(assetId: string): Promise<string | null> {
  const existing = urlPromises.get(assetId);
  if (existing) return existing;
  const promise = db.evidence
    .get(assetId)
    .then((asset) => (asset ? getAssetObjectUrl(asset.id, asset.blob) : null))
    .catch(() => null);
  urlPromises.set(assetId, promise);
  return promise;
}

export function forgetAssetUrl(assetId: string): void {
  urlPromises.delete(assetId);
}

export function useAssetUrl(assetId: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setUrl(null);
    if (!assetId) return undefined;
    void loadAssetUrl(assetId).then((resolved) => {
      if (!cancelled) setUrl(resolved);
    });
    return () => {
      cancelled = true;
    };
  }, [assetId]);

  return url;
}

interface EvidenceImageProps {
  assetId: string | null | undefined;
  alt: string;
  className?: string;
  /** Optional caption shown over the bottom edge. */
  label?: string;
}

export function EvidenceImage({ assetId, alt, className, label }: EvidenceImageProps) {
  const url = useAssetUrl(assetId);
  return (
    <div className={`relative overflow-hidden bg-card ${className ?? ''}`}>
      {url ? (
        <img src={url} alt={alt} className="h-full w-full object-cover" draggable={false} />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-xs text-muted">
          {assetId ? 'Loading image…' : 'No image'}
        </div>
      )}
      {label ? (
        <span className="absolute bottom-1.5 left-1.5 rounded-md bg-ink/75 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-white uppercase">
          {label}
        </span>
      ) : null}
    </div>
  );
}
