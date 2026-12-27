/**
 * Ulto core data models (Master Specification Section 5).
 * Strict TypeScript: no implicit any, exact optional properties.
 */

export type UUID = string;

export interface NormalizedROI {
  x: number; // 0.0 to 1.0 (relative top-left X)
  y: number; // 0.0 to 1.0 (relative top-left Y)
  width: number; // 0.0 to 1.0 (relative width)
  height: number; // 0.0 to 1.0 (relative height)
}

export interface TrayGridConfig {
  rows: number; // default: 2
  cols: number; // default: 4 (Cells: A1..A4, B1..B4)
}

export type CaptureMode = 'live' | 'video_upload';
export type SessionStatus = 'setup' | 'capturing' | 'reviewing' | 'reassembling' | 'completed';

export interface Session {
  id: UUID;
  title: string;
  objectCategory: string;
  deviceModel?: string;
  operatorName?: string;
  captureMode: CaptureMode;
  status: SessionStatus;
  safetyConfirmedAt: string; // ISO 8601 string
  roiConfig: NormalizedROI;
  trayGridConfig: TrayGridConfig;
  createdAt: string;
  updatedAt: string;
}

export type AssetKind = 'baseline' | 'before' | 'after' | 'closeup' | 'tray_photo';

export interface EvidenceAsset {
  id: UUID;
  sessionId: UUID;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  blob: Blob; // Binary image payload — never base64 inside JSON documents
  width: number;
  height: number;
  byteSize: number;
  kind: AssetKind;
  createdAt: string;
  /** Set when a merge/split unlinks this asset. Evidence rows are never hard-deleted mid-session. */
  orphanedAt?: string;
}

export type StepState = 'candidate' | 'confirmed' | 'edited' | 'rejected' | 'merged';

export type TriggerSource =
  | 'auto_state_machine'
  | 'manual_tap'
  | 'voice'
  | 'bluetooth_shutter'
  | 'video_keyframe';

export interface FastenerObservation {
  visible_count: number | null;
  confidence: 'high' | 'low' | 'unknown';
  note: string;
}

export interface AIStepAnalysis {
  observed_action: string;
  visible_changes: string[];
  fastener_observation: FastenerObservation;
  affected_region_hint: string;
  uncertainties: string[];
  suggested_reassembly: string;
  reversible_flag: boolean;
  review_required: boolean;
  model_used: string;
  is_mock: boolean;
}

export interface Step {
  id: UUID;
  sessionId: UUID;
  sequence: number;
  beforeAssetId: UUID;
  afterAssetId: UUID;
  closeupAssetIds: UUID[];
  state: StepState;
  triggerSource: TriggerSource;
  aiSuggestion?: AIStepAnalysis;
  confirmedAction: string;
  operatorNotes: string;
  isReversible: boolean;
  reassemblyWarning?: string;
  changeScore?: number;
  createdAt: string;
  updatedAt: string;
}

export type PartType = 'fastener_group' | 'cover' | 'cable_connector' | 'component' | 'clip' | 'other';
export type VerificationState = 'ai_suggested' | 'user_confirmed';

export interface PartRecord {
  id: UUID;
  sessionId: UUID;
  sourceStepId: UUID;
  label: string;
  partType: PartType;
  quantity: number | null;
  trayCellCode: string; // e.g., "A1", "B4"
  sourceRegion?: NormalizedROI;
  verificationState: VerificationState;
  reconciledInReassembly: boolean;
}

export type DependencyType = 'blocks' | 'non_reversible' | 'alignment_critical';

export interface ActionDependency {
  id: UUID;
  sessionId: UUID;
  fromStepId: UUID;
  toStepId: UUID;
  dependencyType: DependencyType;
  note: string;
}

export interface CaptureSettings {
  motionThreshold: number; // Default: 18.0
  settlingMs: number; // Default: 1200
  changeThreshold: number; // Default: 12.0
  lightingRejectThreshold: number; // Default: 25.0
  enableHandLandmarker: boolean; // Default: false
  enableVoiceTriggers: boolean; // Default: false
}

/** Relational archive document written to /session.json inside the zip bundle. */
export interface SessionArchive {
  schemaVersion: 1;
  exportedAt: string;
  app: 'ulto';
  session: Session;
  steps: Step[];
  parts: PartRecord[];
  dependencies: ActionDependency[];
}

export const DISCLAIMER_TEXT =
  'Ulto is an assisted visual documentation and procedural memory tool. It records observed physical steps and does not certify electrical safety, structural integrity, regulatory compliance, or repair correctness. Disassembly and reassembly are performed solely at the operator\'s own risk. Always consult the original manufacturer service manuals and adhere to qualified workshop safety procedures.';

export const DEFAULT_ROI: NormalizedROI = { x: 0.1, y: 0.1, width: 0.8, height: 0.8 };
export const DEFAULT_TRAY_GRID: TrayGridConfig = { rows: 2, cols: 4 };

export const DEFAULT_CAPTURE_SETTINGS: CaptureSettings = {
  motionThreshold: 18.0,
  settlingMs: 1200,
  changeThreshold: 12.0,
  lightingRejectThreshold: 25.0,
  enableHandLandmarker: false,
  enableVoiceTriggers: false,
};

export const OBJECT_CATEGORIES = [
  'Consumer Electronics',
  'Appliance',
  'Mechanical',
  'Tool',
  'Other',
] as const;

export interface SafetyChecklist {
  disconnectedFromMains: boolean;
  noDamagedLiIonCells: boolean;
  workstationClear: boolean;
  notProhibitedScope: boolean;
}

export const SAFETY_CHECKLIST_ITEMS: { key: keyof SafetyChecklist; label: string }[] = [
  { key: 'disconnectedFromMains', label: 'Device is completely disconnected from AC mains electrical power.' },
  { key: 'noDamagedLiIonCells', label: 'Object contains no swollen, punctured, or venting Lithium-ion cells.' },
  { key: 'workstationClear', label: 'Workstation is clear of flammable liquids and conductive debris.' },
  {
    key: 'notProhibitedScope',
    label:
      'Object is NOT a microwave oven, CRT display, mains power supply, EV/high-voltage pack (> 60V), or a device with a compromised Lithium-ion cell.',
  },
];

export const PROHIBITED_SCOPE_ITEMS: string[] = [
  'Microwave ovens (high-voltage capacitive discharge hazard)',
  'Cathode Ray Tube (CRT) monitors or televisions (implosion and high-voltage shock hazard)',
  'Switch-mode mains power supplies or open-frame AC/DC transformers',
  'Electric vehicle (EV) powertrains or industrial high-voltage DC battery packs (> 60V)',
  'Mechanically swollen, punctured, or thermally compromised Lithium-ion cells',
];

export const HAZARD_DISPOSAL_GUIDANCE: string[] = [
  'Stop work and do not open the enclosure.',
  'Discharge or handle high-voltage parts only through a qualified technician.',
  'Place damaged Lithium-ion cells in a fire-resistant container, away from flammable material, and take them to an authorised battery recycling point.',
  'Record the condition in your session notes and contact local hazardous-waste services for disposal.',
];
