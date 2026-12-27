/**
 * Capture state machine (Master Specification Section 6).
 *
 * IDLE -> BASELINE -> ACTIVITY -> SETTLING -> CHANGE_CHECK -> CANDIDATE -> CONFIRM
 *                                       ^            |              |
 *                                       |            | rejected /   | confirmed
 *                                       |            | lighting /   v
 *                                       +------------+ no-change -> BASELINE
 */
import { stdDev } from '../utils/mathUtils';

export type CaptureState = 'IDLE' | 'BASELINE' | 'ACTIVITY' | 'SETTLING' | 'CHANGE_CHECK' | 'CANDIDATE' | 'CONFIRM';

export interface StateMachineThresholds {
  motionThreshold: number;
  settlingMs: number;
  changeThreshold: number;
  lightingRejectThreshold: number;
  stabilityLimit: number;
  settlingMinStableFrames: number;
  settlingWindowMs: number;
  activityWindowSize: number;
}

export const DEFAULT_THRESHOLDS: StateMachineThresholds = {
  motionThreshold: 18.0,
  settlingMs: 1200,
  changeThreshold: 12.0,
  lightingRejectThreshold: 25.0,
  stabilityLimit: 4.0,
  settlingMinStableFrames: 3,
  settlingWindowMs: 300,
  activityWindowSize: 5,
};

export interface MetricSample {
  activityScore: number;
  stabilityScore?: number;
  lightingShiftScore: number;
  roiChangeScore: number;
  handDetected: boolean;
  timestamp: number;
}

export type MachineEventType =
  | 'state_transition'
  | 'candidate'
  | 'suppressed'
  | 'confirmed'
  | 'rejected';

export interface MachineEvent {
  type: MachineEventType;
  from?: CaptureState;
  to?: CaptureState;
  reason: string;
  timestamp: number;
}

export interface TickResult {
  state: CaptureState;
  events: MachineEvent[];
  stabilityScore: number;
  lastReason: string;
  candidateReady: boolean;
}

export class CaptureStateMachine {
  private current: CaptureState = 'IDLE';
  private readonly cfg: StateMachineThresholds;
  private activityWindow: number[] = [];
  private quietSince: number | null = null;
  private settlingStartedAt = 0;
  private settlingStableStreak = 0;
  private settlingLastStability = 0;
  private lastReason = 'Idle — session not armed';
  private _stabilityScore = 0;

  constructor(thresholds: Partial<StateMachineThresholds> = {}) {
    this.cfg = { ...DEFAULT_THRESHOLDS, ...thresholds };
  }

  get state(): CaptureState {
    return this.current;
  }

  get thresholds(): StateMachineThresholds {
    return { ...this.cfg };
  }

  get stabilityScore(): number {
    return this._stabilityScore;
  }

  get reason(): string {
    return this.lastReason;
  }

  get isCandidate(): boolean {
    return this.current === 'CANDIDATE';
  }

  /** Arm the machine: IDLE -> BASELINE. The caller pins the baseline frame in the engine. */
  arm(timestamp: number): TickResult {
    const events: MachineEvent[] = [];
    this.activityWindow = [];
    this.quietSince = null;
    this.settlingStableStreak = 0;
    if (this.current === 'IDLE') {
      this.transition('BASELINE', 'Session armed — baseline pinned', timestamp, events);
    } else {
      this.current = 'BASELINE';
      this.lastReason = 'Baseline re-armed';
    }
    return this.result(events);
  }

  reset(): void {
    this.current = 'IDLE';
    this.activityWindow = [];
    this.quietSince = null;
    this.settlingStableStreak = 0;
    this.lastReason = 'Idle — session not armed';
    this._stabilityScore = 0;
  }

  private result(events: MachineEvent[]): TickResult {
    return {
      state: this.current,
      events,
      stabilityScore: this._stabilityScore,
      lastReason: this.lastReason,
      candidateReady: this.current === 'CANDIDATE',
    };
  }

  private transition(to: CaptureState, reason: string, timestamp: number, events: MachineEvent[]): void {
    const from = this.current;
    if (from === to) return;
    this.current = to;
    this.lastReason = reason;
    events.push({ type: 'state_transition', from, to, reason, timestamp });
  }

  private suppress(reason: string, timestamp: number, events: MachineEvent[]): void {
    this.lastReason = reason;
    events.push({ type: 'suppressed', reason, timestamp });
    this.quietSince = null;
    this.settlingStableStreak = 0;
    this.transition('BASELINE', reason, timestamp, events);
  }

  /** Feed one throttled frame's metrics into the machine. */
  tick(sample: MetricSample): TickResult {
    const events: MachineEvent[] = [];
    const ts = sample.timestamp;

    // Trailing activity window -> stability score (std dev of last 5 cycles).
    this.activityWindow.push(sample.activityScore);
    while (this.activityWindow.length > this.cfg.activityWindowSize) this.activityWindow.shift();
    this._stabilityScore = sample.stabilityScore ?? stdDev(this.activityWindow);

    switch (this.current) {
      case 'IDLE':
        break;

      case 'BASELINE': {
        if (sample.activityScore > this.cfg.motionThreshold) {
          this.quietSince = null;
          this.transition('ACTIVITY', `Motion detected (activity ${sample.activityScore.toFixed(1)} > ${this.cfg.motionThreshold})`, ts, events);
        } else if (sample.handDetected) {
          this.quietSince = null;
          this.transition('ACTIVITY', 'Hand landmark detected inside ROI', ts, events);
        }
        break;
      }

      case 'ACTIVITY': {
        if (sample.activityScore > this.cfg.motionThreshold) {
          this.quietSince = null;
          this.lastReason = `Hands active (activity ${sample.activityScore.toFixed(1)}) — capture suppressed`;
        } else if (sample.activityScore < this.cfg.motionThreshold) {
          if (this.quietSince === null) this.quietSince = ts;
          const quietFor = ts - this.quietSince;
          if (quietFor >= this.cfg.settlingMs) {
            this.settlingStartedAt = ts;
            this.settlingStableStreak = 0;
            this.quietSince = null;
            // Stability during SETTLING is judged on settling frames only, so a
            // previous motion spike cannot leak into the settling score.
            this.activityWindow = [];
            this._stabilityScore = 0;
            this.transition('SETTLING', `Stillness for ${this.cfg.settlingMs} ms — checking stability`, ts, events);
          }
        }
        break;
      }

      case 'SETTLING': {
        if (sample.activityScore > this.cfg.motionThreshold || this._stabilityScore > this.cfg.stabilityLimit) {
          this.lastReason = `Motion resumed during settling (activity ${sample.activityScore.toFixed(1)}, σ ${this._stabilityScore.toFixed(1)})`;
          this.settlingStableStreak = 0;
          this.quietSince = ts;
          this.transition('ACTIVITY', this.lastReason, ts, events);
          break;
        }
        this.settlingStableStreak += 1;
        this.settlingLastStability = this._stabilityScore;
        const elapsed = ts - this.settlingStartedAt;
        if (this.settlingStableStreak >= this.cfg.settlingMinStableFrames && elapsed >= this.cfg.settlingWindowMs) {
          this.lastReason = `Scene stable (σ ${this.settlingLastStability.toFixed(2)} < ${this.cfg.stabilityLimit})`;
          this.transition('CHANGE_CHECK', this.lastReason, ts, events);
          this.evaluateChange(sample, events);
        }
        break;
      }

      case 'CHANGE_CHECK':
        // Normally resolved inside evaluateChange in the same tick.
        this.evaluateChange(sample, events);
        break;

      case 'CANDIDATE':
      case 'CONFIRM':
        // Waiting for explicit operator action (confirm / edit / reject).
        break;
    }

    return this.result(events);
  }

  private evaluateChange(sample: MetricSample, events: MachineEvent[]): void {
    const ts = sample.timestamp;
    if (sample.lightingShiftScore > this.cfg.lightingRejectThreshold) {
      this.suppress(
        `Lighting change rejected (Δ luminance ${sample.lightingShiftScore.toFixed(1)} > ${this.cfg.lightingRejectThreshold})`,
        ts,
        events,
      );
      return;
    }
    if (sample.roiChangeScore < this.cfg.changeThreshold) {
      this.suppress(
        `Transient intrusion — no visible change (Δ ROI ${sample.roiChangeScore.toFixed(1)} < ${this.cfg.changeThreshold})`,
        ts,
        events,
      );
      return;
    }
    this.lastReason = `Structural change detected (Δ ROI ${sample.roiChangeScore.toFixed(1)}) — candidate ready`;
    this.transition('CANDIDATE', this.lastReason, ts, events);
    events.push({ type: 'candidate', reason: this.lastReason, timestamp: ts });
  }

  /**
   * Force a candidate from the current frame (manual shutter tap, voice
   * "capture", or Bluetooth shutter key). Works from BASELINE or CANDIDATE.
   */
  forceCandidate(timestamp: number, changeScore = 0, sourceLabel = 'Manual capture'): TickResult {
    const events: MachineEvent[] = [];
    if (this.current === 'IDLE') return this.result(events);
    this.lastReason = `${sourceLabel} — candidate ready`;
    this.transition('CANDIDATE', this.lastReason, timestamp, events);
    events.push({ type: 'candidate', reason: this.lastReason, timestamp });
    return { ...this.result(events), stabilityScore: changeScore >= 0 ? this._stabilityScore : this._stabilityScore };
  }

  /** Operator confirmed (or edited) the active candidate. CANDIDATE -> CONFIRM -> BASELINE. */
  confirm(timestamp: number): TickResult {
    const events: MachineEvent[] = [];
    if (this.current !== 'CANDIDATE') return this.result(events);
    this.transition('CONFIRM', 'Step confirmed — adopting new baseline', timestamp, events);
    events.push({ type: 'confirmed', reason: this.lastReason, timestamp });
    this.quietSince = null;
    this.settlingStableStreak = 0;
    this.transition('BASELINE', 'New baseline adopted', timestamp, events);
    return this.result(events);
  }

  /** Operator rejected/discarded the active candidate. CANDIDATE -> BASELINE. */
  reject(timestamp: number): TickResult {
    const events: MachineEvent[] = [];
    if (this.current !== 'CANDIDATE') return this.result(events);
    events.push({ type: 'rejected', reason: 'Candidate discarded by operator', timestamp });
    this.quietSince = null;
    this.settlingStableStreak = 0;
    this.transition('BASELINE', 'Candidate discarded — baseline kept', timestamp, events);
    return this.result(events);
  }
}
