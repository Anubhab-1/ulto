/** Zod schemas used to validate imported session archives. */
import { z } from 'zod';

const roiSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().min(0).max(1),
  height: z.number().min(0).max(1),
});

const trayGridSchema = z.object({
  rows: z.number().int().min(1).max(8),
  cols: z.number().int().min(1).max(12),
});

const sessionSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  objectCategory: z.string(),
  deviceModel: z.string().optional(),
  operatorName: z.string().optional(),
  captureMode: z.enum(['live', 'video_upload']),
  status: z.enum(['setup', 'capturing', 'reviewing', 'reassembling', 'completed']),
  safetyConfirmedAt: z.string(),
  roiConfig: roiSchema,
  trayGridConfig: trayGridSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});

const aiSuggestionSchema = z.object({
  observed_action: z.string(),
  visible_changes: z.array(z.string()),
  fastener_observation: z.object({
    visible_count: z.number().int().nullable(),
    confidence: z.enum(['high', 'low', 'unknown']),
    note: z.string(),
  }),
  affected_region_hint: z.string(),
  uncertainties: z.array(z.string()),
  suggested_reassembly: z.string(),
  reversible_flag: z.boolean(),
  review_required: z.boolean(),
  model_used: z.string(),
  is_mock: z.boolean(),
});

const stepSchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  sequence: z.number().int(),
  beforeAssetId: z.string().min(1),
  afterAssetId: z.string().min(1),
  closeupAssetIds: z.array(z.string()),
  state: z.enum(['candidate', 'confirmed', 'edited', 'rejected', 'merged']),
  triggerSource: z.enum(['auto_state_machine', 'manual_tap', 'voice', 'bluetooth_shutter', 'video_keyframe']),
  aiSuggestion: aiSuggestionSchema.optional(),
  confirmedAction: z.string(),
  operatorNotes: z.string(),
  isReversible: z.boolean(),
  reassemblyWarning: z.string().optional(),
  changeScore: z.number().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const partSchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  sourceStepId: z.string().min(1),
  label: z.string().min(1),
  partType: z.enum(['fastener_group', 'cover', 'cable_connector', 'component', 'clip', 'other']),
  quantity: z.number().int().nullable(),
  trayCellCode: z.string().min(1),
  sourceRegion: roiSchema.optional(),
  verificationState: z.enum(['ai_suggested', 'user_confirmed']),
  reconciledInReassembly: z.boolean(),
});

const dependencySchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  fromStepId: z.string().min(1),
  toStepId: z.string().min(1),
  dependencyType: z.enum(['blocks', 'non_reversible', 'alignment_critical']),
  note: z.string(),
});

export const sessionArchiveSchema = z.object({
  schemaVersion: z.literal(1),
  exportedAt: z.string(),
  app: z.literal('ulto'),
  session: sessionSchema,
  steps: z.array(stepSchema),
  parts: z.array(partSchema),
  dependencies: z.array(dependencySchema),
});

export type SessionArchiveInput = z.infer<typeof sessionArchiveSchema>;
