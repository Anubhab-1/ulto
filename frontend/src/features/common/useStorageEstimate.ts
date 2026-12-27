import { useCallback, useEffect, useState } from 'react';
import { getStorageEstimate, type StorageEstimate } from '../../db/repositories';

const STORAGE_WARNING_PERCENT = 75;

export interface StorageUsage extends StorageEstimate {
  warning: boolean;
  refresh: () => void;
}

export function useStorageEstimate(refreshKey = 0): StorageUsage {
  const [estimate, setEstimate] = useState<StorageEstimate>({ usage: 0, quota: 0, percent: 0 });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void getStorageEstimate().then((next) => {
      if (!cancelled) setEstimate(next);
    });
    return () => {
      cancelled = true;
    };
  }, [refreshKey, tick]);

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  return { ...estimate, warning: estimate.percent >= STORAGE_WARNING_PERCENT, refresh };
}
