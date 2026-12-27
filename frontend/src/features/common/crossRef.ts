/** In-memory cross-reference between the timeline (steps) and the tray grid (cells). */
import { useSyncExternalStore } from 'react';

export interface CrossRefState {
  stepId: string | null;
  cellCode: string | null;
}

let current: CrossRefState = { stepId: null, cellCode: null };
const listeners = new Set<() => void>();

export function setCrossRef(patch: Partial<CrossRefState>): void {
  current = { ...current, ...patch };
  for (const listener of listeners) listener();
}

export function getCrossRef(): CrossRefState {
  return current;
}

export function clearCrossRef(): void {
  if (current.stepId === null && current.cellCode === null) return;
  current = { stepId: null, cellCode: null };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useCrossRef(): CrossRefState {
  return useSyncExternalStore(subscribe, getCrossRef, getCrossRef);
}
