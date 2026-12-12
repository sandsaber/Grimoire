import { validateControlRecordPayload } from '../persistence/ControlRecordPayloadPolicy';
import type { DurableStorage } from '../persistence/DurableStorage';
import type {
  RecordSchema,
  VersionedRecord,
  VersionedRecordReadResult,
} from '../persistence/VersionedRecord';
import { VersionedRepository } from '../persistence/VersionedRepository';
import {
  EXECUTION_INTERACTIONS_PATH,
  EXECUTION_RECONCILIATIONS_PATH,
  EXECUTION_RUNS_PATH,
  EXECUTION_SESSIONS_PATH,
  SETTINGS_TRANSITIONS_PATH,
  SHUTDOWN_CHECKPOINTS_PATH,
} from './ExecutionControlPaths';
import type {
  ExecutionInteractionRecord,
  ExecutionReconciliationRecord,
  ExecutionRunRecord,
  ExecutionSessionRecord,
  SettingsTransitionRecord,
  ShutdownCheckpointRecord,
} from './ExecutionControlRecords';
import {
  executionInteractionRecordSchema,
  executionReconciliationRecordSchema,
  executionRunRecordSchema,
  executionSessionRecordSchema,
  settingsTransitionRecordSchema,
  shutdownCheckpointRecordSchema,
} from './ExecutionControlSchemas';

interface ControlRepositoryOptions<TRecord> {
  readonly storage: DurableStorage;
  readonly namespace: string;
  readonly schema: RecordSchema<TRecord>;
  readonly payloadId: (record: TRecord) => string;
  readonly now?: () => number;
}

// Sync clients can append the writer's device name to a second copy. A suffix alone
// proves nothing. Leave ambiguous or unreadable records visible to the D5 checks.
async function listControlRecordIds<T>(
  records: VersionedRepository<T>,
  payloadId: (record: T) => string,
): Promise<string[]> {
  const ids = await records.listRecordIds();
  const listed = new Set(ids);
  for (const id of ids) {
    const originalId = /^([a-z]+-[0-9a-f]{32})-[a-zA-Z0-9_][a-zA-Z0-9_-]*$/.exec(id)?.[1];
    if (originalId && listed.has(originalId) && await records.isRedundantCopy(id, originalId, payloadId)) {
      listed.delete(id);
    }
  }
  return [...listed];
}

export class RevisionedControlRepository<TRecord> {
  private readonly records: VersionedRepository<TRecord>;

  constructor(private readonly options: ControlRepositoryOptions<TRecord>) {
    this.records = new VersionedRepository({
      ...options,
      validatePayload: validateControlRecordPayload,
    });
  }

  read(recordId: string): Promise<VersionedRecordReadResult<TRecord>> {
    return this.records.read(recordId);
  }

  listRecordIds(): Promise<string[]> {
    return listControlRecordIds(this.records, this.options.payloadId);
  }

  create(recordId: string, record: TRecord): Promise<VersionedRecord<TRecord>> {
    return this.records.save(recordId, record, null);
  }

  update(
    recordId: string,
    expectedRevision: number,
    mutation: (record: TRecord) => TRecord,
  ): Promise<VersionedRecord<TRecord>> {
    return this.records.mutate(recordId, expectedRevision, mutation);
  }

  /** Removes a record the conversation that owned it no longer has (D4). */
  removeIfPresent(recordId: string): Promise<void> {
    return this.records.removeIfPresent(recordId);
  }
}

export class AppendOnlyControlRepository<TRecord> {
  private readonly records: VersionedRepository<TRecord>;

  constructor(private readonly options: ControlRepositoryOptions<TRecord>) {
    this.records = new VersionedRepository({
      ...options,
      validatePayload: validateControlRecordPayload,
    });
  }

  read(recordId: string): Promise<VersionedRecordReadResult<TRecord>> {
    return this.records.read(recordId);
  }

  listRecordIds(): Promise<string[]> {
    return listControlRecordIds(this.records, this.options.payloadId);
  }

  append(recordId: string, record: TRecord): Promise<VersionedRecord<TRecord>> {
    return this.records.save(recordId, record, null);
  }

  /**
   * Removes a record the conversation that owned it no longer has (D4).
   *
   * Append-only is a rule about what may be *written*: evidence is never
   * rewritten, so a later reading cannot be quietly replaced by an earlier one.
   * It says nothing about a conversation the user deleted, whose evidence has
   * nothing left to be evidence about.
   */
  removeIfPresent(recordId: string): Promise<void> {
    return this.records.removeIfPresent(recordId);
  }
}

export class ExecutionControlRepositories {
  readonly sessions: RevisionedControlRepository<ExecutionSessionRecord>;
  readonly runs: RevisionedControlRepository<ExecutionRunRecord>;
  readonly interactions: RevisionedControlRepository<ExecutionInteractionRecord>;
  readonly reconciliations: AppendOnlyControlRepository<ExecutionReconciliationRecord>;
  readonly settingsTransitions: RevisionedControlRepository<SettingsTransitionRecord>;
  readonly shutdownCheckpoints: RevisionedControlRepository<ShutdownCheckpointRecord>;

  constructor(storage: DurableStorage, now?: () => number) {
    this.sessions = new RevisionedControlRepository({
      storage,
      namespace: EXECUTION_SESSIONS_PATH,
      schema: executionSessionRecordSchema,
      payloadId: record => record.executionSessionId,
      now,
    });
    this.runs = new RevisionedControlRepository({
      storage,
      namespace: EXECUTION_RUNS_PATH,
      schema: executionRunRecordSchema,
      payloadId: record => record.runId,
      now,
    });
    this.interactions = new RevisionedControlRepository({
      storage,
      namespace: EXECUTION_INTERACTIONS_PATH,
      schema: executionInteractionRecordSchema,
      payloadId: record => record.interactionId,
      now,
    });
    this.reconciliations = new AppendOnlyControlRepository({
      storage,
      namespace: EXECUTION_RECONCILIATIONS_PATH,
      schema: executionReconciliationRecordSchema,
      payloadId: record => record.reconciliationId,
      now,
    });
    this.settingsTransitions = new RevisionedControlRepository({
      storage,
      namespace: SETTINGS_TRANSITIONS_PATH,
      schema: settingsTransitionRecordSchema,
      payloadId: record => record.transitionId,
      now,
    });
    this.shutdownCheckpoints = new RevisionedControlRepository({
      storage,
      namespace: SHUTDOWN_CHECKPOINTS_PATH,
      schema: shutdownCheckpointRecordSchema,
      payloadId: record => record.checkpointId,
      now,
    });
  }
}
