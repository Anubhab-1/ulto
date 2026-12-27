import { describe, expect, it } from 'vitest';
import { CaptureStateMachine, DEFAULT_THRESHOLDS, type MetricSample } from '../src/capture/captureStateMachine';

function sample(timestamp: number, over: Partial<MetricSample> = {}): MetricSample {
  return {
    activityScore: 0,
    lightingShiftScore: 0,
    roiChangeScore: 0,
    handDetected: false,
    timestamp,
    ...over,
  };
}

/** Drive the machine from BASELINE through motion, settling and change check. */
function runChange(machine: CaptureStateMachine, opts: { roiChange?: number; lightingShift?: number; start?: number } = {}) {
  const start = opts.start ?? 100;
  const roiChange = opts.roiChange ?? 20;
  const lightingShift = opts.lightingShift ?? 0;
  let events: string[] = [];
  let result = machine.tick(sample(start, { activityScore: 32 }));
  events = events.concat(result.events.map((e) => e.type));
  expect(result.state).toBe('ACTIVITY');

  // Keep moving for two more frames.
  machine.tick(sample(start + 100, { activityScore: 28 }));
  machine.tick(sample(start + 200, { activityScore: 26 }));

  // Hand withdrawn but not yet settled: still < settlingMs (1200 ms).
  result = machine.tick(sample(start + 300, { activityScore: 2 }));
  expect(result.state).toBe('ACTIVITY');
  result = machine.tick(sample(start + 1300, { activityScore: 2 }));
  expect(result.state).toBe('ACTIVITY'); // 1000 ms of stillness
  result = machine.tick(sample(start + 1500, { activityScore: 2 }));
  expect(result.state).toBe('SETTLING'); // 1200 ms of stillness reached

  // 3 stable frames across 300 ms, then CHANGE_CHECK in the same tick.
  result = machine.tick(sample(start + 1600, { activityScore: 2, lightingShiftScore: lightingShift, roiChangeScore: roiChange }));
  expect(result.state).toBe('SETTLING');
  result = machine.tick(sample(start + 1700, { activityScore: 1.5, lightingShiftScore: lightingShift, roiChangeScore: roiChange }));
  expect(result.state).toBe('SETTLING');
  result = machine.tick(sample(start + 1800, { activityScore: 1.2, lightingShiftScore: lightingShift, roiChangeScore: roiChange }));
  for (const e of result.events) events.push(e.type);
  return { result, events };
}

describe('CaptureStateMachine', () => {
  it('starts IDLE and ignores ticks until armed', () => {
    const machine = new CaptureStateMachine();
    expect(machine.state).toBe('IDLE');
    const result = machine.tick(sample(100, { activityScore: 40 }));
    expect(result.state).toBe('IDLE');
    expect(result.events).toHaveLength(0);

    const armed = machine.arm(200);
    expect(armed.state).toBe('BASELINE');
    expect(armed.events[0]).toMatchObject({ type: 'state_transition', from: 'IDLE', to: 'BASELINE' });
  });

  it('uses the documented default thresholds', () => {
    expect(DEFAULT_THRESHOLDS.motionThreshold).toBe(18.0);
    expect(DEFAULT_THRESHOLDS.settlingMs).toBe(1200);
    expect(DEFAULT_THRESHOLDS.changeThreshold).toBe(12.0);
    expect(DEFAULT_THRESHOLDS.lightingRejectThreshold).toBe(25.0);
    expect(DEFAULT_THRESHOLDS.stabilityLimit).toBe(4.0);
  });

  it('walks BASELINE -> ACTIVITY -> SETTLING -> CHANGE_CHECK -> CANDIDATE -> CONFIRM -> BASELINE', () => {
    const machine = new CaptureStateMachine();
    machine.arm(0);
    const { result, events } = runChange(machine, { roiChange: 20 });
    expect(result.state).toBe('CANDIDATE');
    expect(result.candidateReady).toBe(true);
    expect(result.events.some((e) => e.type === 'candidate')).toBe(true);
    expect(events).toContain('candidate');

    const confirmed = machine.confirm(2000);
    expect(confirmed.events.some((e) => e.type === 'confirmed')).toBe(true);
    expect(confirmed.state).toBe('BASELINE');
    expect(confirmed.events.some((e) => e.type === 'state_transition' && e.to === 'CONFIRM')).toBe(true);
  });

  it('triggers ACTIVITY from BASELINE when a hand landmark intersects the ROI', () => {
    const machine = new CaptureStateMachine();
    machine.arm(0);
    const result = machine.tick(sample(100, { activityScore: 1, handDetected: true }));
    expect(result.state).toBe('ACTIVITY');
    expect(result.lastReason).toContain('Hand landmark');
  });

  it('does not raise a candidate while the hand is still moving', () => {
    const machine = new CaptureStateMachine();
    machine.arm(0);
    let result = machine.tick(sample(100, { activityScore: 30 }));
    expect(result.state).toBe('ACTIVITY');
    // Never still for settlingMs: activity keeps spiking.
    for (let t = 200; t <= 3000; t += 100) {
      result = machine.tick(sample(t, { activityScore: t % 300 === 0 ? 5 : 30 }));
      expect(result.state).toBe('ACTIVITY');
    }
    expect(result.candidateReady).toBe(false);
  });

  it('returns to ACTIVITY on a motion spike during SETTLING', () => {
    const machine = new CaptureStateMachine();
    machine.arm(0);
    machine.tick(sample(100, { activityScore: 30 }));
    machine.tick(sample(200, { activityScore: 2 }));
    let result = machine.tick(sample(1500, { activityScore: 2 }));
    expect(result.state).toBe('SETTLING');
    result = machine.tick(sample(1600, { activityScore: 25 }));
    expect(result.state).toBe('ACTIVITY');
    expect(result.lastReason).toContain('Motion resumed');
  });

  it('rejects ambient lighting flicker and returns to BASELINE', () => {
    const machine = new CaptureStateMachine();
    machine.arm(0);
    const { result } = runChange(machine, { roiChange: 20, lightingShift: 40 });
    expect(result.state).toBe('BASELINE');
    expect(result.candidateReady).toBe(false);
    expect(result.events.some((e) => e.type === 'suppressed' && e.reason.includes('Lighting change rejected'))).toBe(true);
    expect(result.lastReason).toContain('Lighting change rejected');
    // No candidate event was emitted.
    expect(result.events.some((e) => e.type === 'candidate')).toBe(false);
  });

  it('suppresses a transient hand intrusion with no visible change', () => {
    const machine = new CaptureStateMachine();
    machine.arm(0);
    const { result } = runChange(machine, { roiChange: 4, lightingShift: 2 });
    expect(result.state).toBe('BASELINE');
    expect(result.events.some((e) => e.type === 'suppressed' && e.reason.includes('Transient intrusion'))).toBe(true);
    expect(result.candidateReady).toBe(false);
  });

  it('accepts a change exactly at the change threshold and rejects lighting exactly at the limit', () => {
    const atThreshold = new CaptureStateMachine();
    atThreshold.arm(0);
    expect(runChange(atThreshold, { roiChange: 12, lightingShift: 0 }).result.state).toBe('CANDIDATE');

    const atLightingLimit = new CaptureStateMachine();
    atLightingLimit.arm(0);
    expect(runChange(atLightingLimit, { roiChange: 20, lightingShift: 25.01 }).result.state).toBe('BASELINE');
  });

  it('allows the operator to discard a candidate without changing the baseline', () => {
    const machine = new CaptureStateMachine();
    machine.arm(0);
    runChange(machine, { roiChange: 20 });
    const rejected = machine.reject(2000);
    expect(rejected.state).toBe('BASELINE');
    expect(rejected.events.some((e) => e.type === 'rejected')).toBe(true);
    // Confirm is a no-op when no candidate is active.
    expect(machine.confirm(2100).state).toBe('BASELINE');
    // Machine can detect the next change after rejection.
    const next = runChange(machine, { roiChange: 22, start: 3000 });
    expect(next.result.state).toBe('CANDIDATE');
  });

  it('ignores ticks while a candidate awaits operator review', () => {
    const machine = new CaptureStateMachine();
    machine.arm(0);
    runChange(machine, { roiChange: 20 });
    const result = machine.tick(sample(5000, { activityScore: 50, roiChangeScore: 60 }));
    expect(result.state).toBe('CANDIDATE');
  });

  it('forces a candidate from BASELINE for manual / voice / Bluetooth capture', () => {
    const machine = new CaptureStateMachine();
    machine.arm(0);
    const forced = machine.forceCandidate(500, 0, 'Manual capture');
    expect(forced.state).toBe('CANDIDATE');
    expect(forced.events.some((e) => e.type === 'candidate')).toBe(true);
    expect(forced.lastReason).toContain('Manual capture');
    expect(machine.confirm(600).state).toBe('BASELINE');
  });

  it('does not force a candidate before the session is armed', () => {
    const machine = new CaptureStateMachine();
    expect(machine.forceCandidate(100, 0, 'Manual capture').state).toBe('IDLE');
  });

  it('exposes a trailing-window stability score', () => {
    const machine = new CaptureStateMachine();
    machine.arm(0);
    machine.tick(sample(100, { activityScore: 20 }));
    expect(machine.stabilityScore).toBe(0); // single sample
    machine.tick(sample(200, { activityScore: 20 }));
    expect(machine.stabilityScore).toBe(0); // two identical samples
    machine.tick(sample(300, { activityScore: 10 }));
    expect(machine.stabilityScore).toBeGreaterThan(4);
  });
});
