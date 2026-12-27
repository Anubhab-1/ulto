import {
  AlertTriangle,
  Bug,
  Camera,
  CheckCircle2,
  Crosshair,
  ListChecks,
  Loader2,
  Mic,
  MicOff,
  OctagonAlert,
  Play,
  RefreshCw,
  ShieldAlert,
  Video,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  loadCaptureSettings,
  subscribeCaptureSettings,
  thresholdsFromSettings,
} from '../../capture/captureSettings';
import {
  CameraServiceError,
  mapCameraError,
  startCameraStream,
  startDemoStream,
  type ActiveCameraSource,
  type CameraSourceKind,
} from '../../capture/cameraService';
import {
  CaptureStateMachine,
  type CaptureState,
  type TickResult,
} from '../../capture/captureStateMachine';
import { FrameDiffEngine, type FrameMetrics } from '../../capture/frameDiffEngine';
import { HandSignalDetector, type HandSignal } from '../../capture/handSignal';
import {
  HandsFreeController,
  type HandsFreeCommand,
  type HandsFreeSource,
} from '../../capture/handsFreeTrigger';
import {
  addEvidenceAsset,
  addPart,
  appendStep,
  attachAiSuggestion,
  confirmStep,
  getSession,
  listParts,
  listSteps,
  rejectStep,
  updateSession,
} from '../../db/repositories';
import { analyzePair } from '../../services/apiClient';
import {
  DEFAULT_CAPTURE_SETTINGS,
  DEFAULT_ROI,
  HAZARD_DISPOSAL_GUIDANCE,
  type CaptureSettings,
  type NormalizedROI,
  type PartType,
  type Session,
  type Step,
  type TriggerSource,
} from '../../types/models';
import { getAssetObjectUrl, captureVideoFrame, STILL_JPEG_QUALITY } from '../../utils/blobUtils';
import { trayCellCodes } from '../../utils/mathUtils';
import { isVoiceSupported } from '../../utils/voiceRecognition';
import type { ViewName } from '../../app/routes';
import { DebugHudOverlay, INITIAL_HUD, type HudSnapshot } from '../debugHud/DebugHudOverlay';
import { Modal } from '../common/Modal';
import { previousStepsSummaryFrom } from '../common/stepMeta';
import { CalibrationOverlay } from './CalibrationOverlay';
import { CameraViewport } from './CameraViewport';
import { CandidateCard, type CandidateDraft, type CandidateInfo } from './CandidateCard';
import { StepEditModal } from '../timeline/StepEditModal';

interface CaptureWorkspaceProps {
  sessionId: string;
  onNavigate: (view: ViewName) => void;
}

interface Notice {
  tone: 'success' | 'danger' | 'info';
  text: string;
}

const EMPTY_DRAFT: CandidateDraft = {
  title: '',
  notes: '',
  reversible: true,
  cell: 'A1',
  partLabel: '',
  partQty: '1',
  partType: 'fastener_group',
};

const EMPTY_VOICE = { listening: false, supported: false, transcript: '', error: null as string | null };

function waitForVideoReady(video: HTMLVideoElement, timeoutMs = 6000): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const started = performance.now();
    const check = (): void => {
      if (video.readyState >= 2 && video.videoWidth > 0) {
        resolve(true);
        return;
      }
      if (performance.now() - started > timeoutMs) {
        resolve(false);
        return;
      }
      window.setTimeout(check, 80);
    };
    check();
  });
}

export function CaptureWorkspace({ sessionId, onNavigate }: CaptureWorkspaceProps) {
  const videoRef = useRef<HTMLVideoElement>(null);

  const [session, setSession] = useState<Session | null>(null);
  const [sessionMissing, setSessionMissing] = useState(false);
  const [draftRoi, setDraftRoi] = useState<NormalizedROI>(DEFAULT_ROI);
  const [calibrating, setCalibrating] = useState(true);
  const [sourceKind, setSourceKind] = useState<CameraSourceKind | null>(null);
  const [starting, setStarting] = useState(false);
  const [cameraError, setCameraError] = useState<CameraServiceError | null>(null);
  const [baselineReady, setBaselineReady] = useState(false);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [hudVisible, setHudVisible] = useState(false);
  const [settings, setSettings] = useState<CaptureSettings>(() => loadCaptureSettings());
  const [voice, setVoice] = useState(EMPTY_VOICE);
  const [candidate, setCandidate] = useState<CandidateInfo | null>(null);
  const [draft, setDraft] = useState<CandidateDraft>(EMPTY_DRAFT);
  const [occupiedCells, setOccupiedCells] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [halted, setHalted] = useState(false);
  const [editingStep, setEditingStep] = useState<Step | null>(null);

  // ---- refs (read inside the animation loop and event handlers) ----
  const engineRef = useRef(new FrameDiffEngine());
  const machineRef = useRef(new CaptureStateMachine(thresholdsFromSettings(loadCaptureSettings())));
  const detectorRef = useRef<HandSignalDetector | null>(null);
  const cameraRef = useRef<ActiveCameraSource | null>(null);
  const hfRef = useRef<HandsFreeController | null>(null);

  const sessionRef = useRef<Session | null>(null);
  const roiRef = useRef<NormalizedROI>(DEFAULT_ROI);
  const draftRoiRef = useRef<NormalizedROI>(DEFAULT_ROI);
  const calibratingRef = useRef(true);
  const haltedRef = useRef(false);
  const baselineReadyRef = useRef(false);
  const baselineAssetIdRef = useRef<string | null>(null);
  const baselineBlobRef = useRef<Blob | null>(null);
  const candidateRef = useRef<CandidateInfo | null>(null);
  const draftRef = useRef<CandidateDraft>(EMPTY_DRAFT);
  const savingRef = useRef(false);
  const creatingCandidateRef = useRef(false);
  const settingsRef = useRef<CaptureSettings>(settings);
  const voiceRef = useRef(EMPTY_VOICE);

  const fpsRef = useRef(0);
  const framesInWindowRef = useRef(0);
  const fpsWindowStartRef = useRef(0);
  const procMsRef = useRef(0);
  const lastHudRef = useRef<{ at: number; state: string; reason: string }>({ at: 0, state: '', reason: '' });

  const commandHandlerRef = useRef<(cmd: HandsFreeCommand, src: HandsFreeSource) => void>(() => undefined);
  const openCandidateRef = useRef<(source: TriggerSource, changeScore: number) => Promise<void>>(async () => undefined);
  const tickRef = useRef<(now: number) => void>(() => undefined);

  sessionRef.current = session;
  draftRoiRef.current = draftRoi;
  draftRef.current = draft;
  settingsRef.current = settings;
  voiceRef.current = voice;

  const setCandidateInfo = useCallback((info: CandidateInfo | null) => {
    candidateRef.current = info;
    setCandidate(info);
  }, []);

  const setRoiValues = useCallback((next: NormalizedROI) => {
    roiRef.current = next;
  }, []);

  const handleDraftRoi = useCallback((next: NormalizedROI) => {
    setDraftRoi(next);
    draftRoiRef.current = next;
  }, []);

  const updateDraft = useCallback((patch: Partial<CandidateDraft>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
  }, []);

  // ---- load session ----
  useEffect(() => {
    let cancelled = false;
    void getSession(sessionId).then((loaded) => {
      if (cancelled) return;
      if (!loaded) {
        setSessionMissing(true);
        return;
      }
      setSession(loaded);
      sessionRef.current = loaded;
      setRoiValues(loaded.roiConfig);
      handleDraftRoi(loaded.roiConfig);
      if (loaded.status === 'capturing') setHudVisible(false);
    });
    return () => {
      cancelled = true;
    };
  }, [sessionId, setRoiValues, handleDraftRoi]);

  // ---- notice auto-dismiss ----
  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(null), 6500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // ---- camera source management ----
  const stopSource = useCallback(() => {
    cameraRef.current?.stop();
    cameraRef.current = null;
  }, []);

  const startSource = useCallback(
    async (forceDemo: boolean) => {
      const video = videoRef.current;
      if (!video) return;
      stopSource();
      setStarting(true);
      setCameraError(null);
      setSourceKind(null);
      baselineReadyRef.current = false;
      setBaselineReady(false);
      calibratingRef.current = true;
      setCalibrating(true);
      try {
        const source = forceDemo ? await startDemoStream(video) : await startCameraStream(video);
        cameraRef.current = source;
        setSourceKind(source.kind);
        const ready = await waitForVideoReady(video);
        if (!ready) {
          throw new CameraServiceError(
            'unknown',
            'No video frames arrived from the camera.',
            'Close other camera apps and try again, or switch on Demo Mode.',
          );
        }
        engineRef.current.reset();
      } catch (err) {
        stopSource();
        setCameraError(err instanceof CameraServiceError ? err : mapCameraError(err));
      } finally {
        setStarting(false);
      }
    },
    [stopSource],
  );

  // Start the camera only after the session (and therefore the <video> element) exists.
  const hasSession = session !== null;
  useEffect(() => {
    if (!hasSession) return undefined;
    void startSource(false);
    return () => {
      stopSource();
    };
  }, [hasSession, startSource, stopSource]);

  // ---- arm baseline (capture full-res baseline still + pin 160x120 signature) ----
  const armFreshBaseline = useCallback(async () => {
    const video = videoRef.current;
    const currentSession = sessionRef.current;
    if (!video || !currentSession || video.readyState < 2 || video.videoWidth === 0) return;
    try {
      const frame = engineRef.current.extractNormalized(video, roiRef.current);
      engineRef.current.pinBaseline(frame);
      machineRef.current.reset();
      machineRef.current.arm(performance.now());
      const shot = await captureVideoFrame(video, STILL_JPEG_QUALITY);
      const asset = await addEvidenceAsset({
        sessionId: currentSession.id,
        blob: shot.blob,
        width: shot.width,
        height: shot.height,
        kind: 'baseline',
      });
      baselineAssetIdRef.current = asset.id;
      baselineBlobRef.current = shot.blob;
      baselineReadyRef.current = true;
      setBaselineReady(true);
      getAssetObjectUrl(asset.id, asset.blob);
    } catch (err) {
      baselineReadyRef.current = false;
      setBaselineReady(false);
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Could not capture the baseline frame.',
      });
    }
  }, []);

  const handleStartCapture = useCallback(async () => {
    const currentSession = sessionRef.current;
    if (!currentSession) return;
    const nextRoi = draftRoiRef.current;
    setRoiValues(nextRoi);
    calibratingRef.current = false;
    setCalibrating(false);
    try {
      await updateSession(currentSession.id, { roiConfig: nextRoi, status: 'capturing' });
    } catch {
      // non-fatal: the session keeps its old ROI until the next save
    }
    await armFreshBaseline();
  }, [armFreshBaseline, setRoiValues]);

  const handleRecalibrate = useCallback(() => {
    if (candidateRef.current) return;
    calibratingRef.current = true;
    setCalibrating(true);
    baselineReadyRef.current = false;
    setBaselineReady(false);
    machineRef.current.reset();
    handleDraftRoi(roiRef.current);
    if (hfRef.current?.isVoiceListening) hfRef.current.stopVoice();
    setDraft((prev) => ({ ...prev }));
  }, [handleDraftRoi]);

  // ---- candidate handling ----
  const openCandidate = useCallback(
    async (source: TriggerSource, changeScore: number): Promise<void> => {
      if (creatingCandidateRef.current || candidateRef.current) return;
      const video = videoRef.current;
      const currentSession = sessionRef.current;
      const beforeId = baselineAssetIdRef.current;
      const beforeBlob = baselineBlobRef.current;
      if (!video || !currentSession || !beforeId || !beforeBlob) {
        machineRef.current.reject(performance.now());
        return;
      }
      creatingCandidateRef.current = true;
      try {
        let shot;
        try {
          shot = await captureVideoFrame(video, STILL_JPEG_QUALITY);
        } catch {
          machineRef.current.reject(performance.now());
          return;
        }
        const afterAsset = await addEvidenceAsset({
          sessionId: currentSession.id,
          blob: shot.blob,
          width: shot.width,
          height: shot.height,
          kind: 'after',
        });
        getAssetObjectUrl(afterAsset.id, afterAsset.blob);

        const existingSteps = await listSteps(currentSession.id);
        const parts = await listParts(currentSession.id);
        const occupied: Record<string, string> = {};
        for (const part of parts) {
          const qty = part.quantity !== null ? `${part.quantity}x ` : '';
          occupied[part.trayCellCode] = `${qty}${part.label}`;
        }
        setOccupiedCells(occupied);

        const step = await appendStep({
          sessionId: currentSession.id,
          beforeAssetId: beforeId,
          afterAssetId: afterAsset.id,
          triggerSource: source,
          state: 'candidate',
          changeScore,
        });

        const cellList = trayCellCodes(currentSession.trayGridConfig.rows, currentSession.trayGridConfig.cols);
        const freeCell = cellList.find((code) => !(code in occupied)) ?? cellList[0] ?? 'A1';
        setDraft({ ...EMPTY_DRAFT, cell: freeCell });

        const info: CandidateInfo = {
          stepId: step.id,
          sequence: step.sequence,
          beforeAssetId: beforeId,
          afterAssetId: afterAsset.id,
          beforeBlob,
          afterBlob: shot.blob,
          ai: null,
          aiStatus: 'pending',
          aiError: null,
          source,
          changeScore,
          previousStepsSummary: previousStepsSummaryFrom(existingSteps, step.sequence),
        };
        setCandidateInfo(info);

        void analyzePair({
          beforeBlob,
          afterBlob: shot.blob,
          objectLabel: currentSession.title,
          stepNumber: step.sequence,
          previousStepsSummary: info.previousStepsSummary,
        })
          .then(async (ai) => {
            await attachAiSuggestion(step.id, ai).catch(() => undefined);
            setCandidateInfo(
              candidateRef.current && candidateRef.current.stepId === step.id
                ? { ...candidateRef.current, ai, aiStatus: 'done' }
                : candidateRef.current,
            );
          })
          .catch((err: unknown) => {
            const message = err instanceof Error ? err.message : 'AI suggestion unavailable.';
            setCandidateInfo(
              candidateRef.current && candidateRef.current.stepId === step.id
                ? { ...candidateRef.current, aiStatus: 'failed', aiError: message }
                : candidateRef.current,
            );
          });
      } catch (err) {
        machineRef.current.reject(performance.now());
        setNotice({
          tone: 'danger',
          text: err instanceof Error ? err.message : 'Could not store the candidate step.',
        });
      } finally {
        creatingCandidateRef.current = false;
      }
    },
    [setCandidateInfo],
  );
  openCandidateRef.current = openCandidate;

  const adoptNewBaseline = useCallback((afterAssetId: string, afterBlob: Blob) => {
    const video = videoRef.current;
    let pinned = false;
    if (video && video.readyState >= 2 && video.videoWidth > 0) {
      try {
        engineRef.current.pinBaseline(engineRef.current.extractNormalized(video, roiRef.current));
        pinned = true;
      } catch {
        pinned = false;
      }
    }
    if (!pinned) engineRef.current.adoptLastAsBaseline();
    baselineAssetIdRef.current = afterAssetId;
    baselineBlobRef.current = afterBlob;
  }, []);

  const handleConfirmCandidate = useCallback(async (): Promise<void> => {
    const cand = candidateRef.current;
    const currentSession = sessionRef.current;
    if (!cand || !currentSession || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const d = draftRef.current;
      const aiTitle = cand.ai?.observed_action.trim() ?? '';
      const title = d.title.trim() || aiTitle || `Step ${cand.sequence}: physical change`;
      const edited = cand.ai !== null && title !== aiTitle;
      const reversible = d.reversible;
      const warning = reversible
        ? ''
        : 'Non-reversible action observed (adhesive, snap-stress, heat-stake, or possible damage). Inspect before reversing.';

      // Advance the state machine and pin the new baseline before any await so
      // the same physical change is never detected twice.
      machineRef.current.confirm(performance.now());
      adoptNewBaseline(cand.afterAssetId, cand.afterBlob);

      await confirmStep(cand.stepId, {
        action: title,
        notes: d.notes.trim(),
        isReversible: reversible,
        reassemblyWarning: warning,
        edited,
      });
      const label = d.partLabel.trim();
      if (label) {
        const qtyNum = Number.parseInt(d.partQty, 10);
        await addPart({
          sessionId: currentSession.id,
          sourceStepId: cand.stepId,
          label,
          partType: d.partType,
          quantity: Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : null,
          trayCellCode: d.cell,
          verificationState: 'user_confirmed',
        });
      }
      setCandidateInfo(null);
      setNotice({
        tone: 'success',
        text: `Step ${cand.sequence} confirmed${label ? ` · ${label} → cell ${d.cell}` : ''}. New baseline adopted.`,
      });
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Could not save the step.' });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [adoptNewBaseline, setCandidateInfo]);

  const handleDiscardCandidate = useCallback(async (): Promise<void> => {
    const cand = candidateRef.current;
    if (!cand || savingRef.current) return;
    machineRef.current.reject(performance.now());
    setCandidateInfo(null);
    try {
      await rejectStep(cand.stepId);
      setNotice({ tone: 'info', text: `Candidate step ${cand.sequence} discarded. Baseline kept.` });
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Could not discard the candidate.' });
    }
  }, [setCandidateInfo]);

  const handleManualCapture = useCallback(
    async (source: TriggerSource): Promise<void> => {
      if (calibratingRef.current || haltedRef.current || !baselineReadyRef.current) return;
      if (candidateRef.current) {
        setNotice({ tone: 'info', text: 'Confirm or discard the current candidate first.' });
        return;
      }
      if (creatingCandidateRef.current) return;
      const label =
        source === 'voice' ? 'Voice “capture”' : source === 'bluetooth_shutter' ? 'Bluetooth shutter' : 'Manual capture';
      machineRef.current.forceCandidate(performance.now(), 0, label);
      await openCandidate(source, 0);
    },
    [openCandidate],
  );

  // ---- frame loop (single rAF loop, throttled to 10 FPS by the engine) ----
  tickRef.current = (now: number) => {
    if (haltedRef.current || calibratingRef.current || !baselineReadyRef.current || candidateRef.current) return;
    const video = videoRef.current;
    if (!video || video.readyState < 2 || video.videoWidth === 0) return;
    const engine = engineRef.current;
    if (engine.isThrottled(now)) return;

    const start = performance.now();
    let metrics: FrameMetrics | null = null;
    try {
      metrics = engine.processFrame(video, roiRef.current, now);
    } catch {
      return;
    }
    procMsRef.current = performance.now() - start;
    if (!metrics) return;

    framesInWindowRef.current += 1;
    if (now - fpsWindowStartRef.current >= 1000) {
      fpsRef.current = (framesInWindowRef.current * 1000) / (now - fpsWindowStartRef.current);
      framesInWindowRef.current = 0;
      fpsWindowStartRef.current = now;
    }

    const detector = detectorRef.current;
    const hand: HandSignal | null =
      detector && settingsRef.current.enableHandLandmarker ? detector.detect(video, roiRef.current, now) : null;

    const machine = machineRef.current;
    const result: TickResult = machine.tick({
      activityScore: metrics.activityScore,
      lightingShiftScore: metrics.lightingShiftScore,
      roiChangeScore: metrics.roiChangeScore,
      handDetected: hand?.roiIntersect ?? false,
      timestamp: now,
    });

    const candidateEvent = result.events.some((event) => event.type === 'candidate');
    if (candidateEvent && result.state === 'CANDIDATE') {
      void openCandidateRef.current('auto_state_machine', metrics.roiChangeScore);
    }

    const last = lastHudRef.current;
    const stateChanged = last.state !== result.state || last.reason !== result.lastReason;
    if (stateChanged || now - last.at >= 160) {
      lastHudRef.current = { at: now, state: result.state, reason: result.lastReason };
      setHud({
        state: result.state,
        reason: result.lastReason,
        activityScore: metrics.activityScore,
        stabilityScore: result.stabilityScore,
        roiChangeScore: metrics.roiChangeScore,
        lightingShiftScore: metrics.lightingShiftScore,
        fps: fpsRef.current,
        procMs: procMsRef.current,
        handDetected: hand?.roiIntersect ?? false,
        handAvailable: hand?.available ?? false,
        voiceListening: voiceRef.current.listening,
        voiceSupported: voiceRef.current.supported,
      });
    }
  };

  useEffect(() => {
    let raf = 0;
    const frame = (now: number): void => {
      tickRef.current(now);
      raf = window.requestAnimationFrame(frame);
    };
    raf = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(raf);
  }, []);

  // ---- hands-free controller (keyboard + voice) ----
  useEffect(() => {
    const controller = new HandsFreeController({
      onCommand: (command, source) => commandHandlerRef.current(command, source),
      onVoiceStateChange: (listening, supported) => {
        setVoice((prev) => ({ ...prev, listening, supported }));
      },
      onTranscript: (transcript, isFinal) => {
        setVoice((prev) => ({ ...prev, transcript: isFinal ? transcript : `${transcript}…` }));
      },
      onError: (message) => setVoice((prev) => ({ ...prev, error: message })),
    });
    hfRef.current = controller;
    controller.attachKeyboard(window);
    setVoice((prev) => ({ ...prev, supported: isVoiceSupported() }));
    if (loadCaptureSettings().enableVoiceTriggers) controller.startVoice();
    return () => {
      controller.dispose();
      hfRef.current = null;
    };
  }, []);

  commandHandlerRef.current = (command: HandsFreeCommand, source: HandsFreeSource) => {
    if (haltedRef.current) return;
    if (calibratingRef.current) return;
    if (command === 'capture') {
      const trigger: TriggerSource =
        source === 'voice' ? 'voice' : source === 'bluetooth_shutter' ? 'bluetooth_shutter' : 'manual_tap';
      void handleManualCapture(trigger);
    } else if (command === 'confirm') {
      if (candidateRef.current) void handleConfirmCandidate();
    } else if (command === 'reject') {
      if (candidateRef.current) void handleDiscardCandidate();
    }
  };

  // ---- settings subscription (thresholds, hand landmarker, voice auto-start) ----
  useEffect(
    () =>
      subscribeCaptureSettings((next) => {
        settingsRef.current = next;
        setSettings(next);
        if (candidateRef.current) return;
        const prev = machineRef.current.thresholds;
        if (
          prev.motionThreshold !== next.motionThreshold ||
          prev.settlingMs !== next.settlingMs ||
          prev.changeThreshold !== next.changeThreshold ||
          prev.lightingRejectThreshold !== next.lightingRejectThreshold
        ) {
          const fresh = new CaptureStateMachine(thresholdsFromSettings(next));
          machineRef.current = fresh;
          if (baselineReadyRef.current) fresh.arm(performance.now());
        }
      }),
    [],
  );

  useEffect(() => {
    if (!settings.enableVoiceTriggers) return undefined;
    const controller = hfRef.current;
    if (controller && !controller.isVoiceListening) controller.startVoice();
    return undefined;
  }, [settings.enableVoiceTriggers]);

  useEffect(() => {
    if (!settings.enableHandLandmarker) {
      detectorRef.current?.close();
      detectorRef.current = null;
      return undefined;
    }
    let cancelled = false;
    const detector = new HandSignalDetector();
    detectorRef.current = detector;
    void detector.init().then((ok) => {
      if (cancelled) {
        detector.close();
        return;
      }
      if (!ok) {
        detectorRef.current = null;
        setNotice({
          tone: 'info',
          text: 'Hand Landmarker model could not load (offline?). Capture continues without it.',
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [settings.enableHandLandmarker]);

  useEffect(
    () => () => {
      detectorRef.current?.close();
      detectorRef.current = null;
    },
    [],
  );

  // ---- voice toggle / demo toggle / halt ----
  const toggleVoice = useCallback(() => {
    const controller = hfRef.current;
    if (!controller) return;
    if (controller.isVoiceListening) {
      controller.stopVoice();
    } else if (!isVoiceSupported()) {
      setNotice({ tone: 'info', text: 'Voice recognition is not supported in this browser. Use Space / Enter / a Bluetooth shutter.' });
    } else {
      controller.startVoice();
    }
  }, []);

  const toggleDemoMode = useCallback(() => {
    if (candidateRef.current || creatingCandidateRef.current) {
      setNotice({ tone: 'info', text: 'Confirm or discard the current candidate before switching camera source.' });
      return;
    }
    void startSource(sourceKind !== 'demo');
  }, [sourceKind, startSource]);

  const handleHalt = useCallback(async () => {
    haltedRef.current = true;
    setHalted(true);
    machineRef.current.reset();
    hfRef.current?.stopVoice();
    const currentSession = sessionRef.current;
    if (currentSession) {
      try {
        await updateSession(currentSession.id, { status: 'setup' });
      } catch {
        // session status is non-fatal
      }
    }
  }, []);

  const handleResume = useCallback(async () => {
    haltedRef.current = false;
    setHalted(false);
    calibratingRef.current = false;
    setCalibrating(false);
    await armFreshBaseline();
  }, [armFreshBaseline]);

  const openEditDetails = useCallback(async (): Promise<void> => {
    const cand = candidateRef.current;
    if (!cand) return;
    try {
      const steps = await listSteps(sessionRef.current?.id ?? sessionId, true);
      const step = steps.find((s) => s.id === cand.stepId);
      if (step) setEditingStep(step);
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Could not open the step editor.' });
    }
  }, [sessionId]);

  const handleEditSaved = useCallback(
    (saved: Step) => {
      setEditingStep(null);
      const cand = candidateRef.current;
      if (!cand || cand.stepId !== saved.id) return;
      if (saved.state === 'confirmed' || saved.state === 'edited') {
        machineRef.current.confirm(performance.now());
        adoptNewBaseline(cand.afterAssetId, cand.afterBlob);
        setCandidateInfo(null);
        setNotice({ tone: 'success', text: `Step ${cand.sequence} confirmed with edits. New baseline adopted.` });
      } else if (saved.state === 'rejected') {
        machineRef.current.reject(performance.now());
        setCandidateInfo(null);
      }
    },
    [adoptNewBaseline, setCandidateInfo],
  );

  // ---- derived UI data ----
  const cells = useMemo(() => {
    const config = session?.trayGridConfig ?? { rows: 2, cols: 4 };
    return trayCellCodes(config.rows, config.cols);
  }, [session]);

  const statusPill = useMemo(() => {
    if (halted) return { label: 'HALTED', cls: 'bg-danger text-white' };
    if (calibrating) return { label: 'CALIBRATING', cls: 'bg-white/95 text-ink' };
    if (!baselineReady) return { label: 'STARTING…', cls: 'bg-white/95 text-muted' };
    switch (hud.state) {
      case 'BASELINE':
        return { label: 'STABLE', cls: 'bg-success text-white' };
      case 'ACTIVITY':
        return { label: 'MOTION DETECTED', cls: 'bg-accent text-white' };
      case 'SETTLING':
        return { label: 'SETTLING', cls: 'bg-warning text-ink' };
      case 'CHANGE_CHECK':
        return { label: 'CHECKING CHANGE', cls: 'bg-warning text-ink' };
      case 'CANDIDATE':
        return { label: 'CANDIDATE READY', cls: 'bg-accent text-white' };
      default:
        return { label: (hud.state as CaptureState | 'OFF') === 'OFF' ? 'OFFLINE' : hud.state, cls: 'bg-white/95 text-ink' };
    }
  }, [halted, calibrating, baselineReady, hud.state]);

  if (sessionMissing) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="text-xl font-bold text-ink">Session not found</h1>
        <p className="mt-2 text-sm text-muted">It may have been deleted from this device.</p>
        <button type="button" className="btn-primary mt-4" onClick={() => onNavigate('home')}>
          Back to sessions
        </button>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="flex items-center justify-center gap-2 px-4 py-24 text-sm text-muted">
        <Loader2 size={18} className="animate-spin" /> Loading session…
      </div>
    );
  }

  const captureDisabled = !baselineReady || calibrating || halted || candidate !== null || starting;

  return (
    <div className="mx-auto w-full max-w-6xl px-3 py-4 pb-44 sm:px-6">
      {/* Header row with persistent halt control */}
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-bold tracking-[0.18em] text-accent uppercase">Live capture</p>
          <h1 className="truncate text-xl font-extrabold tracking-tight text-ink sm:text-2xl">{session.title}</h1>
          <p className="text-xs text-muted">
            {session.objectCategory}
            {session.deviceModel ? ` · ${session.deviceModel}` : ''} · Tray {session.trayGridConfig.rows}×
            {session.trayGridConfig.cols}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-secondary min-h-11 px-3 text-sm" onClick={() => onNavigate('timeline')}>
            <ListChecks size={16} />
            Timeline
          </button>
          <button
            type="button"
            className="btn-secondary min-h-11 px-3 text-sm"
            onClick={handleRecalibrate}
            disabled={calibrating || halted || candidate !== null}
          >
            <Crosshair size={16} />
            Recalibrate
          </button>
          <button
            type="button"
            className="min-h-11 rounded-xl border-2 border-danger bg-white px-3 py-2 text-sm font-bold text-danger transition-colors hover:bg-danger-soft"
            onClick={() => void handleHalt()}
          >
            <span className="inline-flex items-center gap-1.5">
              <OctagonAlert size={16} />
              Halt — Hazardous Condition Encountered
            </span>
          </button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0">
          <CameraViewport videoRef={videoRef} sourceKind={sourceKind}>
            {/* Status pill */}
            <div
              className={`absolute top-3 right-3 z-20 flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-bold tracking-wide shadow-md ${statusPill.cls}`}
              role="status"
              aria-live="polite"
            >
              <span className="h-2 w-2 rounded-full bg-current" />
              {statusPill.label}
            </div>

            {sourceKind === 'demo' ? (
              <span className="absolute top-3 left-1/2 z-20 -translate-x-1/2 rounded-full bg-ink/85 px-3 py-1 text-[10px] font-bold tracking-[0.16em] text-white uppercase">
                Demo mode
              </span>
            ) : null}

            {calibrating && sourceKind ? <CalibrationOverlay roi={draftRoi} onChange={handleDraftRoi} /> : null}

            <DebugHudOverlay hud={hud} visible={hudVisible} />

            {starting ? (
              <div className="absolute inset-0 z-30 flex items-center justify-center bg-ink/70 text-white">
                <span className="flex items-center gap-2 text-sm font-semibold">
                  <Loader2 size={18} className="animate-spin" /> Starting camera…
                </span>
              </div>
            ) : null}

            {cameraError ? (
              <div className="absolute inset-0 z-30 flex items-center justify-center bg-ink/85 p-4">
                <div className="max-w-sm rounded-2xl bg-white p-4 text-center shadow-xl">
                  <AlertTriangle className="mx-auto text-warning" size={26} />
                  <h2 className="mt-2 text-base font-bold text-ink">
                    {cameraError.code === 'permission_denied' ? 'Camera permission denied' : cameraError.code === 'no_camera' ? 'No rear camera found' : cameraError.code === 'camera_busy' ? 'Camera is busy' : cameraError.code === 'insecure_context' ? 'Camera needs HTTPS' : 'Camera unavailable'}
                  </h2>
                  <p className="mt-1 text-sm text-ink">{cameraError.message}</p>
                  <p className="mt-1 text-xs text-muted">{cameraError.recovery}</p>
                  <div className="mt-3 flex flex-col gap-2">
                    <button type="button" className="btn-primary min-h-11" onClick={() => void startSource(false)}>
                      <RefreshCw size={16} /> Try camera again
                    </button>
                    <button type="button" className="btn-secondary min-h-11" onClick={() => void startSource(true)}>
                      <Video size={16} /> Use Demo Mode
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
          </CameraViewport>

          {/* Below-viewport controls */}
          {calibrating ? (
            <div className="card mt-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-ink">Calibrate the work area</h2>
                  <p className="mt-0.5 text-sm text-muted">
                    ROI: x {Math.round(draftRoi.x * 100)}%, y {Math.round(draftRoi.y * 100)}%, w{' '}
                    {Math.round(draftRoi.width * 100)}%, h {Math.round(draftRoi.height * 100)}%. Only this region is
                    analysed (160×120).
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn-secondary min-h-12"
                    onClick={() => handleDraftRoi({ x: 0.04, y: 0.04, width: 0.92, height: 0.92 })}
                  >
                    Use almost full frame
                  </button>
                  <button
                    type="button"
                    className="btn-primary min-h-12"
                    onClick={() => void handleStartCapture()}
                    disabled={!sourceKind || starting}
                  >
                    <Play size={17} />
                    Start capture (arm baseline)
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-3 rounded-2xl border border-line bg-white p-3 shadow-sm">
              <div className="relative flex items-center justify-between gap-3">
                <button
                  type="button"
                  className={`flex min-h-14 items-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold transition-colors ${
                    voice.listening ? 'border-accent bg-accent/10 text-accent-dark' : 'border-line bg-white text-ink hover:bg-card'
                  }`}
                  onClick={toggleVoice}
                  aria-pressed={voice.listening}
                  title="Voice & Bluetooth trigger"
                >
                  {voice.listening ? <Mic size={18} /> : <MicOff size={18} />}
                  <span className="hidden sm:inline">Voice {voice.listening ? 'on' : 'off'}</span>
                  {voice.listening ? <span className="h-2 w-2 animate-pulse rounded-full bg-accent" /> : null}
                </button>

                <button
                  type="button"
                  className={`flex h-[72px] w-[72px] shrink-0 items-center justify-center rounded-full bg-accent text-white shadow-lg transition-transform active:scale-95 disabled:bg-muted/50 ${
                    hud.state === 'ACTIVITY' || hud.state === 'SETTLING' ? 'animate-pulse-ring' : ''
                  }`}
                  onClick={() => void handleManualCapture('manual_tap')}
                  disabled={captureDisabled}
                  aria-label="Capture step manually"
                  title="Manual shutter (Space)"
                >
                  <Camera size={30} />
                </button>

                <button
                  type="button"
                  className={`flex min-h-14 items-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold transition-colors ${
                    hudVisible ? 'border-ink bg-ink text-white' : 'border-line bg-white text-ink hover:bg-card'
                  }`}
                  onClick={() => setHudVisible((v) => !v)}
                  aria-pressed={hudVisible}
                  title="Toggle debug HUD"
                >
                  <Bug size={18} />
                  <span className="hidden sm:inline">HUD</span>
                </button>
              </div>

              <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-muted">
                <span>
                  Auto-capture: <span className="font-semibold text-ink">{baselineReady ? hud.state : 'starting'}</span>
                  {candidate ? ' · candidate ready — confirm or discard' : baselineReady ? ' · move hands in, then withdraw to settle' : ''}
                </span>
                <span className="hidden sm:inline">
                  Keys: <kbd className="rounded bg-card px-1 font-sans">Space</kbd> capture ·{' '}
                  <kbd className="rounded bg-card px-1 font-sans">Enter</kbd> confirm · volume-up = shutter
                </span>
              </div>
              {voice.listening ? (
                <p className="mt-1.5 text-xs text-muted">
                  Listening… say <span className="font-semibold text-ink">“capture”</span>,{' '}
                  <span className="font-semibold text-ink">“confirm”</span> or{' '}
                  <span className="font-semibold text-ink">“reject”</span>
                  {voice.transcript ? <span className="ml-1 text-ink">· heard: “{voice.transcript}”</span> : null}
                </p>
              ) : null}
              {voice.error ? <p className="mt-1 text-xs text-danger">Voice: {voice.error}</p> : null}
            </div>
          )}

          {notice ? (
            <div
              role="status"
              className={`mt-3 flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-sm font-medium ${
                notice.tone === 'success'
                  ? 'bg-success-soft text-success'
                  : notice.tone === 'danger'
                    ? 'bg-danger-soft text-danger'
                    : 'bg-card text-ink'
              }`}
            >
              {notice.tone === 'success' ? <CheckCircle2 size={17} className="mt-0.5 shrink-0" /> : null}
              <span>{notice.text}</span>
            </div>
          ) : null}
        </div>

        {/* Side panel */}
        <aside className="space-y-3">
          <section className="card p-4">
            <h2 className="text-sm font-bold text-ink">Capture source</h2>
            <p className="mt-1 text-xs text-muted">
              {sourceKind === 'demo'
                ? 'Demo Mode is active: a synthetic workbench animation feeds the same 160×120 edge engine.'
                : sourceKind === 'camera'
                  ? 'Rear camera 720p. Frames are analysed in browser memory only.'
                  : 'No active source.'}
            </p>
            <button
              type="button"
              className="btn-secondary mt-3 min-h-11 w-full text-sm"
              onClick={toggleDemoMode}
              disabled={starting || !!candidate}
            >
              <Video size={16} />
              {sourceKind === 'demo' ? 'Switch to live camera' : 'Use Demo Mode'}
            </button>
          </section>

          <section className="card p-4">
            <h2 className="text-sm font-bold text-ink">How auto-capture works</h2>
            <ol className="mt-2 space-y-1.5 text-xs leading-relaxed text-muted">
              <li>
                <span className="font-semibold text-ink">1. Stable baseline</span> — the ROI is pinned at 160×120.
              </li>
              <li>
                <span className="font-semibold text-ink">2. Hands work</span> — motion above{' '}
                {settings.motionThreshold} suppresses capture.
              </li>
              <li>
                <span className="font-semibold text-ink">3. Settle</span> — {settings.settlingMs} ms of stillness, then a
                300 ms stability check.
              </li>
              <li>
                <span className="font-semibold text-ink">4. Change check</span> — lighting shifts above{' '}
                {settings.lightingRejectThreshold} are rejected; changes above {settings.changeThreshold} become a
                candidate.
              </li>
              <li>
                <span className="font-semibold text-ink">5. Confirm</span> — nothing is committed without you.
              </li>
            </ol>
          </section>

          <section className="card-muted p-4">
            <h2 className="flex items-center gap-1.5 text-sm font-bold text-ink">
              <ShieldAlert size={15} className="text-warning" />
              Safety reminder
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              Ulto records work; it does not certify electrical safety, structural integrity or repair correctness. Work
              only on low-risk, disconnected objects.
            </p>
          </section>

          <section className="card p-4">
            <h2 className="text-sm font-bold text-ink">Tray quick view</h2>
            <div className="mt-2 grid grid-cols-4 gap-1.5" style={{ gridTemplateColumns: `repeat(${session.trayGridConfig.cols}, minmax(0, 1fr))` }}>
              {cells.map((code) => {
                const occupied = occupiedCells[code];
                return (
                  <div
                    key={code}
                    title={occupied ?? 'Empty cell'}
                    className={`rounded-lg border px-1.5 py-2 text-center text-[11px] font-bold ${
                      occupied ? 'border-accent/50 bg-accent/10 text-accent-dark' : 'border-line bg-card text-muted'
                    }`}
                  >
                    {code}
                  </div>
                );
              })}
            </div>
            <button
              type="button"
              className="btn-ghost mt-2 min-h-10 w-full px-2 text-xs"
              onClick={() => onNavigate('parts')}
            >
              Open parts ledger →
            </button>
          </section>
        </aside>
      </div>

      {/* Candidate review drawer */}
      {candidate ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-3 pb-3">
          <CandidateCard
            candidate={candidate}
            draft={draft}
            cells={cells}
            occupiedCells={occupiedCells}
            onDraftChange={updateDraft}
            onConfirm={() => void handleConfirmCandidate()}
            onEditDetails={() => void openEditDetails()}
            onDiscard={() => void handleDiscardCandidate()}
            saving={saving}
          />
        </div>
      ) : null}

      {/* Step edit modal for "Edit details" on a candidate */}
      {editingStep ? (
        <StepEditModal
          step={editingStep}
          session={session}
          framing="candidate"
          initialPart={
            draft.partLabel.trim()
              ? {
                  label: draft.partLabel.trim(),
                  quantity: Number.parseInt(draft.partQty, 10) || null,
                  trayCellCode: draft.cell,
                  partType: draft.partType as PartType,
                }
              : null
          }
          onClose={() => setEditingStep(null)}
          onSaved={handleEditSaved}
        />
      ) : null}

      {/* Halt overlay */}
      {halted ? (
        <Modal
          title="Capture halted — hazardous condition"
          subtitle="Timers are stopped and this session is marked as not completed. All evidence is preserved in IndexedDB."
          onClose={() => undefined}
          locked
          size="md"
          footer={
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className="btn-secondary" onClick={() => onNavigate('home')}>
                Return to sessions
              </button>
              <button type="button" className="btn-primary" onClick={() => void handleResume()}>
                Hazard resolved — resume capture
              </button>
            </div>
          }
        >
          <div className="space-y-3">
            <div className="flex items-start gap-2 rounded-xl bg-danger-soft p-3 text-sm font-medium text-danger">
              <OctagonAlert size={18} className="mt-0.5 shrink-0" />
              Do not continue work on this object until a qualified person confirms it is safe.
            </div>
            <h3 className="text-sm font-bold text-ink">Local hazardous material disposal guidance</h3>
            <ul className="list-disc space-y-1.5 pl-5 text-sm text-ink">
              {HAZARD_DISPOSAL_GUIDANCE.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <p className="text-xs text-muted">
              No images were sent anywhere. The session, steps and tray mappings stay on this device.
            </p>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

export const DEFAULT_CAPTURE_SETTINGS_FOR_TESTS = DEFAULT_CAPTURE_SETTINGS;
