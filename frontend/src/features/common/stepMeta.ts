/** Display metadata for step states, trigger sources and part types. */
import type { PartType, Step, TriggerSource } from '../../types/models';

export type Tone = 'success' | 'warning' | 'danger' | 'neutral' | 'accent';

export const TONE_CLASS: Record<Tone, string> = {
  success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-[#7a5a10]',
  danger: 'bg-danger-soft text-danger',
  neutral: 'bg-card text-muted border border-line',
  accent: 'bg-accent/10 text-accent-dark',
};

export interface StepBadgeInfo {
  label: string;
  tone: Tone;
}

export function stepStatusBadge(step: Step): StepBadgeInfo {
  if (step.state === 'confirmed' || step.state === 'edited') {
    return { label: 'Confirmed', tone: 'success' };
  }
  if (step.state === 'rejected') return { label: 'Rejected', tone: 'neutral' };
  if (step.state === 'merged') return { label: 'Merged', tone: 'neutral' };
  if (step.aiSuggestion?.review_required) {
    return { label: 'Needs Review', tone: 'danger' };
  }
  if (step.aiSuggestion) {
    return { label: 'AI Suggestion — Unconfirmed', tone: 'warning' };
  }
  return { label: 'Candidate — Unconfirmed', tone: 'warning' };
}

export const TRIGGER_LABELS: Record<TriggerSource, string> = {
  auto_state_machine: 'Auto',
  manual_tap: 'Manual',
  voice: 'Voice',
  bluetooth_shutter: 'Bluetooth',
  video_keyframe: 'Video',
};

export const PART_TYPE_LABELS: Record<PartType, string> = {
  fastener_group: 'Fastener group',
  cover: 'Cover',
  cable_connector: 'Cable / connector',
  component: 'Component',
  clip: 'Clip',
  other: 'Other',
};

export const PART_TYPES: PartType[] = ['fastener_group', 'cover', 'cable_connector', 'component', 'clip', 'other'];

export function stepTitle(step: Step): string {
  if (step.confirmedAction.trim()) return step.confirmedAction.trim();
  if (step.aiSuggestion?.observed_action.trim()) return step.aiSuggestion.observed_action.trim();
  return `Step ${step.sequence} — unlabelled change`;
}

export function partSummary(parts: { label: string; quantity: number | null; trayCellCode: string }[]): string {
  if (parts.length === 0) return 'No tray mapping yet';
  return parts
    .map((p) => `${p.quantity !== null ? `${p.quantity}x ` : ''}${p.label} → ${p.trayCellCode}`)
    .join(' · ');
}

export function previousStepsSummaryFrom(steps: Step[], nextSequence: number): string {
  return steps
    .filter((s) => (s.state === 'confirmed' || s.state === 'edited') && s.sequence < nextSequence)
    .slice(-3)
    .map((s) => `${s.sequence}. ${stepTitle(s)}`)
    .join(' | ');
}
