import Dexie, { type Table } from 'dexie';
import type { ActionDependency, EvidenceAsset, PartRecord, Session, Step } from '../types/models';

/**
 * Local-first IndexedDB database. Raw image payloads live ONLY in the
 * `evidence` table as binary Blobs. JSON documents keep asset ids only.
 */
export class UltoDatabase extends Dexie {
  sessions!: Table<Session, string>;
  evidence!: Table<EvidenceAsset, string>;
  steps!: Table<Step, string>;
  parts!: Table<PartRecord, string>;
  dependencies!: Table<ActionDependency, string>;

  constructor(name = 'UltoDatabase') {
    super(name);
    // Schema definition v1
    this.version(1).stores({
      sessions: 'id, status, createdAt',
      evidence: 'id, sessionId, kind, createdAt',
      steps: 'id, sessionId, sequence, state',
      parts: 'id, sessionId, sourceStepId, trayCellCode, reconciledInReassembly',
      dependencies: 'id, sessionId, fromStepId, toStepId',
    });
  }
}

export const db = new UltoDatabase();
