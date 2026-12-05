import type {
  McpServerConfig,
  PermissionMode,
  PermissionResult,
  RewindFilesResult,
  SDKMessage,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';

import {
  type ExecutionBackendDescriptor,
  executionBackendId,
} from '@/core/execution/ExecutionBackendDescriptor';
import {
  type CancellationReason,
  type ExecutionBackend,
  ExecutionDispatchError,
  type ExecutionRecoveryPort,
  type ExecutionRequest,
  type ExecutionRun,
  type ExecutionSession,
  type ExecutionSessionConfig,
  type ExecutionSessionSnapshot,
  type InteractionPort,
  type InteractionResolution,
  type ResultRef,
  type RunRecoveryEvidence,
  type RunRecoveryQuery,
  type RunTerminal,
  type RunTerminalKind,
  type RunTerminalReason,
  type Unsubscribe,
} from '@/core/execution/ExecutionContracts';
import { ExecutionEventQueue } from '@/core/execution/ExecutionEventQueue';
import type {
  ExecutionEvent,
  ExecutionEventScope,
  ProviderExecutionEvent,
} from '@/core/execution/ExecutionEvents';
import type { InteractionId, RunId, SessionInstanceId } from '@/core/execution/ExecutionIds';
import {
  type ResultCommitOutcome,
  settleResultCommit,
} from '@/core/execution/ResultCommit';
import { isRecord } from '@/utils/records';

import {
  CLAUDE_ASK_USER_QUESTION_DIALOG_KIND,
  prepareAskUserQuestionInput,
} from '../runtime/claudeAskUserQuestion';
import type { EffortLevel } from '../types/models';
import { ClaudeExecutionMessageChannel } from './ClaudeExecutionMessageChannel';
import type { ClaudeTranscriptAnswer } from './ClaudeTranscriptRecovery';

export type ClaudeSessionIntent =
  | { readonly kind: 'new' }
  | { readonly kind: 'resume'; readonly sessionId: string; readonly resumeAt?: string }
  | {
    readonly kind: 'fork';
    readonly sourceSessionId: string;
    readonly resumeAt: string;
  };

export interface ClaudeDynamicExecutionConfig {
  readonly model?: string;
  readonly permissionMode?: PermissionMode;
  readonly effortLevel?: EffortLevel | null;
  readonly mcpServers?: Readonly<Record<string, McpServerConfig>>;
}

export type ClaudeDispatchPhase =
  | 'request' | 'query-startup' | 'model' | 'permission-mode' | 'effort' | 'mcp' | 'dispatch';

export interface ClaudeExecutionInvocation {
  /** Opaque provider-owned reference resolved only by the query factory. */
  readonly startupRef: string;
  /** Exact startup-only configuration identity. */
  readonly restartFingerprint: string;
  readonly session?: ClaudeSessionIntent;
  readonly message: SDKUserMessage;
  readonly dynamic?: ClaudeDynamicExecutionConfig;
  readonly allowedTools?: readonly string[];
}

export interface ClaudeExecutionRequestResolver {
  resolve(requestRef: string): Promise<ClaudeExecutionInvocation>;
  /**
   * Resolves input sent into a run that is already going, without starting a
   * new one.
   *
   * The SDK may fold it into the current turn or queue another native turn.
   * Its UUID must remain owned until a result consumes it.
   */
  resolveSteer(requestRef: string): Promise<SDKUserMessage>;
}

export interface ClaudeExecutionQuery extends AsyncIterable<SDKMessage> {
  interrupt(options?: ClaudeExecutionInterruptOptions): Promise<unknown>;
  setPermissionMode(mode: PermissionMode): Promise<void>;
  setModel(model?: string): Promise<void>;
  applyFlagSettings(settings: { readonly effortLevel: EffortLevel | null }): Promise<void>;
  setMcpServers(servers: Record<string, McpServerConfig>): Promise<unknown>;
  rewindFiles(userMessageId: string, options?: { readonly dryRun?: boolean }): Promise<RewindFilesResult>;
  stopTask(taskId: string): Promise<void>;
  onConnectionLost(listener: (error?: Error) => void): Unsubscribe;
  close(): void;
}

export interface ClaudeExecutionInterruptOptions {
  readonly cancelQueued?: boolean;
}

export interface ClaudeExecutionQueryFactoryInput {
  readonly startupRef: string;
  readonly messages: AsyncIterable<SDKUserMessage>;
  readonly nativeSessionRef?: string;
  readonly resumeAt?: string;
  readonly forkSession: boolean;
  readonly signal: AbortSignal;
  readonly canUseTool: (
    toolName: string,
    input: Record<string, unknown>,
    options: ClaudeToolPermissionOptions,
  ) => Promise<PermissionResult>;
  /**
   * The CLI's other way of asking, which newer versions use for questions.
   *
   * `AskUserQuestion` in auto and bypass modes travels as a `request_user_dialog`
   * control request rather than through `canUseTool`, so a host that wires only
   * the latter never sees the question and the agent answers by guessing.
   * Structural rather than the SDK's `OnUserDialog`, because the backend's
   * contract is the kernel's and the SDK type belongs to the adapter that owns
   * the query.
   */
  readonly onUserDialog: (
    request: {
      readonly dialogKind: string;
      readonly payload: unknown;
      readonly toolUseId?: string;
    },
    options: { readonly signal: AbortSignal },
  ) => Promise<unknown>;
}

export interface ClaudeExecutionQueryFactory {
  create(input: ClaudeExecutionQueryFactoryInput): Promise<ClaudeExecutionQuery>;
}

export interface ClaudeToolPermissionOptions {
  readonly signal: AbortSignal;
  readonly requestId: string;
  readonly toolUseId: string;
  readonly decisionReason?: string;
  readonly blockedPath?: string;
  readonly agentID?: string;
  readonly suggestions?: readonly unknown[];
  readonly title?: string;
  readonly displayName?: string;
  readonly description?: string;
}

export interface ClaudePreparedInteraction {
  readonly kind: 'approval' | 'question' | 'plan-decision';
  readonly presentationRef: string;
  readonly responseIds: readonly string[];
  readonly providerResolvedResponseId: string;
  resolve(responseId: string): Promise<PermissionResult>;
  cancel(): Promise<PermissionResult>;
}

/**
 * A permission the provider answered itself, with nobody asked.
 *
 * Two of Claude's rules are policy rather than questions: a tool outside the
 * allow-list this query was started with, and a read-only MCP tool the vault
 * trusts. Opening an interaction for either would put a prompt on screen that
 * has only one possible answer, so the bridge answers instead — and the shape
 * says so, rather than a prepared interaction that resolves itself.
 */
export interface ClaudeResolvedPermission {
  readonly kind: 'resolved';
  readonly result: PermissionResult;
}

export interface ClaudeInteractionBridge {
  prepare(input: {
    readonly toolName: string;
    readonly toolInput: Readonly<Record<string, unknown>>;
    readonly options: ClaudeToolPermissionOptions;
    readonly allowedTools?: readonly string[];
  }): Promise<ClaudePreparedInteraction | ClaudeResolvedPermission>;
}

export interface ClaudeExecutionResultSink {
  storeResult(input: {
    readonly runId: RunId;
    readonly output: string;
    readonly source: 'assistant' | 'native-agent';
    readonly nativeAgentKey?: string;
    readonly signal: AbortSignal;
  }): Promise<ResultCommitOutcome>;
}

export interface ClaudeTaskResultLoader {
  load(input: {
    readonly nativeSessionRef: string;
    readonly taskId: string;
    readonly outputFile: string;
    readonly maxBytes: number;
    readonly signal: AbortSignal;
  }): Promise<string | null>;
}

export type ClaudeReconciliationEvidence =
  | { readonly kind: 'answer'; readonly answer: ClaudeTranscriptAnswer }
  | { readonly kind: 'terminal'; readonly terminal: RunTerminal }
  | { readonly kind: 'unknown'; readonly effectsPossible: boolean };

export interface ClaudeExecutionReconciler {
  reconcile(input: {
    readonly nativeSessionRef: string;
    readonly userMessageId: string;
    /** A cold recovery record cannot prove that no follow-up input was admitted. */
    readonly singleInput?: boolean;
  }): Promise<ClaudeReconciliationEvidence>;
}

export interface ClaudeAuxiliaryQueryPort {
  execute(requestRef: string, signal: AbortSignal): Promise<string>;
}

export interface ClaudeExecutionScheduler {
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

/**
 * A copy of what a rewind is about to overwrite, kept until it succeeds.
 *
 * The SDK's rewind is not transactional: it reports what it *would* change,
 * then changes it, and a failure between those two leaves the vault half
 * rewound. The legacy runtime took a backup between the preview and the apply
 * and restored it when the apply failed or threw, and this is that same safety
 * net expressed as a port — a backend cannot take one itself, because it has no
 * vault.
 */
export interface ClaudeRewindBackupPort {
  create(filesChanged: readonly string[] | undefined): Promise<{
    restore(): Promise<void>;
    cleanup(): Promise<void>;
  } | null>;
}

export interface ClaudeExecutionBackendContext {
  /**
   * Where a dialog left deliberately unanswered is written down.
   *
   * Also records dispatch failures through the host sanitizer. Logging is
   * optional and does not decide whether a turn can run.
   */
  readonly recordDebugLog?: (entry: {
    readonly error?: unknown;
    readonly data: Record<string, unknown>;
    readonly event: string;
    readonly level: 'debug' | 'warn' | 'error';
    readonly scope: string;
  }) => void;
  readonly queryFactory: ClaudeExecutionQueryFactory;
  readonly requestResolver: ClaudeExecutionRequestResolver;
  readonly interactionBridge: ClaudeInteractionBridge;
  readonly resultSink: ClaudeExecutionResultSink;
  readonly taskResultLoader: ClaudeTaskResultLoader;
  readonly reconciler: ClaudeExecutionReconciler;
  readonly auxiliaryQueries: ClaudeAuxiliaryQueryPort;
  readonly scheduler: ClaudeExecutionScheduler;
  readonly sessionInstanceIdFactory: () => SessionInstanceId;
  readonly interactionIdFactory: () => InteractionId;
  readonly rewindBackup?: ClaudeRewindBackupPort;
  /**
   * Says that the session this conversation names cannot be resumed.
   *
   * The SDK answers a resume with a *different* session id when it no longer
   * has the one asked for. The turn is refused — it is not the conversation it
   * claimed to be — but the binding that produced it is still stored, so the
   * next turn asks for the same missing session and is refused the same way.
   * Told about it, the tab can let the binding go and open a new session, which
   * is the difference between a conversation that lost its context and one that
   * cannot take another turn at all.
   */
  readonly onSessionUnusable?: (executionSessionId: string) => void;
  /**
   * Why the SDK connection went away, for the debug log and nothing else.
   *
   * The run event carries no error text — the kernel classifies causes rather
   * than forwarding provider strings, and D7 would have to redact one anyway —
   * so the cause was simply dropped, and a lost connection was indistinguishable
   * from any other in a diagnostic session. The host writes it where redaction
   * already applies.
   */
  readonly reportConnectionLost?: (error: unknown) => void;
  readonly now?: () => number;
  /**
   * How long a run may go **without saying anything** before it is stopped.
   *
   * A liveness window, not a budget for the turn: every event the run produces
   * re-arms it. It used to be armed once at dispatch and only cleared, so ten
   * minutes of work ended exactly like ten minutes of silence.
   */
  readonly runTimeoutMs?: number;
  /**
   * The ceiling a run cannot pass however alive it stays, or `0` for none.
   *
   * Asked when the run arms it, not read once when the backend is built, so
   * the setting behind it reaches the next turn without reloading the plugin.
   */
  readonly runAbsoluteTimeoutMs?: () => number;
  readonly resultCommitTimeoutMs?: number;
  readonly recoveryTimeoutMs?: number;
  /** Startup and configuration may wait for CLI initialization; cleanup stays short. */
  readonly preparationTimeoutMs?: number;
  readonly controlTimeoutMs?: number;
  readonly taskResultLoadTimeoutMs?: number;
  readonly maxResultBytes?: number;
  readonly maxTaskResultBytes?: number;
}

export type ClaudeRewindMode = 'conversation' | 'code-and-conversation';

export interface ClaudeRewindResult {
  readonly canRewind: boolean;
  readonly filesChanged?: readonly string[];
  /** What the preview measured, which is what the surface reports. */
  readonly insertions?: number;
  readonly deletions?: number;
  readonly error?: string;
}

export const CLAUDE_EXECUTION_DESCRIPTOR: ExecutionBackendDescriptor = Object.freeze({
  backendId: executionBackendId('provider-claude'),
  association: Object.freeze({ kind: 'provider', providerId: 'claude' }),
});

interface PendingInteraction {
  readonly interactionId: InteractionId;
  readonly run: ClaudeExecutionRun;
  readonly prepared: ClaudePreparedInteraction;
  readonly complete: (result: PermissionResult) => void;
  selectedResponseId?: string;
  settlementTask?: Promise<void>;
  settled: boolean;
}

interface NativeTaskOwner {
  readonly taskId: string;
  readonly run: ClaudeExecutionRun;
  readonly runId: RunId;
  readonly turnId: string;
  readonly toolUseId?: string;
  readonly parentTaskId?: string;
  readonly terminalNotification: Promise<'completed' | 'failed' | 'stopped'>;
  readonly resolveTerminalNotification: (status: 'completed' | 'failed' | 'stopped') => void;
  cancellationTask?: Promise<void>;
  terminal: boolean;
}

interface NativeTaskFinalization {
  readonly abort: AbortController;
  readonly task: Promise<void>;
}

export class ClaudeExecutionBackend implements
ExecutionBackend,
InteractionPort,
ExecutionRecoveryPort {
  readonly descriptor = CLAUDE_EXECUTION_DESCRIPTOR;
  private readonly sessions = new Map<string, ClaudeExecutionSession>();
  private readonly interactions = new Map<InteractionId, PendingInteraction>();
  private readonly settledInteractions = new Map<InteractionId, string>();
  private readonly permissionTasksByNativeRequest = new Map<string, Promise<PermissionResult>>();
  private readonly completedPermissionRequests: string[] = [];
  private readonly auxiliaryTasks = new Map<AbortController, Promise<string>>();
  private disposalTask: Promise<void> | undefined;
  private disposing = false;

  constructor(private readonly context: ClaudeExecutionBackendContext) {
    requirePositive(context.runTimeoutMs ?? 10 * 60_000, 'Claude run timeout');
    requirePositive(context.resultCommitTimeoutMs ?? 2_000, 'Claude result commit timeout');
    requirePositive(context.recoveryTimeoutMs ?? 2_000, 'Claude recovery timeout');
    requirePositive(context.controlTimeoutMs ?? 2_000, 'Claude control timeout');
    requirePositive(
      context.taskResultLoadTimeoutMs ?? 2_000,
      'Claude task result load timeout',
    );
    requirePositive(context.maxResultBytes ?? 1024 * 1024, 'Claude result byte limit');
    requirePositive(context.maxTaskResultBytes ?? 1024 * 1024, 'Claude task result byte limit');
  }

  async createSession(config: ExecutionSessionConfig): Promise<ExecutionSession> {
    if (this.disposing) {
      throw new Error('Claude execution backend is disposing.');
    }
    const key = String(config.executionSessionId);
    if (this.sessions.has(key)) {
      throw new Error('Claude execution session already exists.');
    }
    const session = new ClaudeExecutionSession(
      config,
      this.context,
      (input, run) => this.requestPermission(input, run),
      run => this.cancelRunInteractions(run),
      () => this.sessions.delete(key),
    );
    this.sessions.set(key, session);
    return session;
  }

  async resolve(resolution: InteractionResolution): Promise<void> {
    const pending = this.interactions.get(resolution.interactionId);
    if (!pending) {
      const settledResponse = this.settledInteractions.get(resolution.interactionId);
      if (settledResponse === resolution.responseId) {
        return;
      }
      if (settledResponse) {
        throw new Error('Claude interaction is already resolved with another response.');
      }
      throw new Error('Claude interaction is not pending.');
    }
    if (pending.selectedResponseId && pending.selectedResponseId !== resolution.responseId) {
      throw new Error('Claude interaction is already resolving another response.');
    }
    if (pending.settled) {
      return;
    }
    if (!pending.prepared.responseIds.includes(resolution.responseId)) {
      throw new Error('Claude interaction response is not allowed.');
    }
    await this.settlePendingInteraction(
      pending,
      resolution.responseId,
      () => pending.prepared.resolve(resolution.responseId),
    );
  }

  async cancel(interactionId: InteractionId): Promise<void> {
    const pending = this.interactions.get(interactionId);
    if (!pending || pending.settled || this.settledInteractions.has(interactionId)) {
      return;
    }
    if (pending.settlementTask) {
      const completed = await withTimeout(
        pending.settlementTask.then(() => true),
        this.context.scheduler,
        this.context.controlTimeoutMs ?? 2_000,
      );
      if (completed !== true) {
        this.failCloseInteraction(pending);
      }
      return;
    }
    await this.settlePendingInteraction(
      pending,
      pending.prepared.providerResolvedResponseId,
      () => pending.prepared.cancel(),
    );
  }

  async reconcile(query: RunRecoveryQuery): Promise<RunRecoveryEvidence> {
    if (query.backendId !== this.descriptor.backendId) {
      return { kind: 'unknown', effectsPossible: false };
    }
    const session = this.sessions.get(String(query.executionSessionId));
    const activeRun = session?.activeExecutionRun;
    if (session?.sessionInstanceId === query.sessionInstanceId && activeRun?.runId === query.runId
      && activeRun.nativeRunRef === query.nativeRunRef) {
      // The registry also reconciles on connection loss. Join the live owner's
      // history read so a cold "unknown" cannot close the chat before its reply.
      const completing = activeRun.completionEvidence;
      if (completing) return completing;
      if (session.isAttached(activeRun)) return { kind: 'running', sessionInstanceId: session.sessionInstanceId };
    }
    if (!query.nativeSessionRef || !query.nativeRunRef) {
      return { kind: 'unknown', effectsPossible: true };
    }
    const evidence = await withTimeout(
      this.context.reconciler.reconcile({
        nativeSessionRef: query.nativeSessionRef,
        userMessageId: query.nativeRunRef,
      }),
      this.context.scheduler,
      this.context.recoveryTimeoutMs ?? 2_000,
    );
    if (!evidence || evidence.kind === 'answer') {
      return { kind: 'unknown', effectsPossible: true };
    }
    return evidence;
  }

  async rewind(input: {
    readonly executionSessionId: string;
    readonly userMessageId: string;
    readonly assistantMessageId: string;
    readonly mode: ClaudeRewindMode;
  }): Promise<ClaudeRewindResult> {
    if (this.disposing) {
      return { canRewind: false, error: 'Claude execution backend is disposing.' };
    }
    const session = this.sessions.get(input.executionSessionId);
    if (!session) {
      return { canRewind: false, error: 'Claude execution session is not active.' };
    }
    return session.rewind(input);
  }

  runAuxiliaryQuery(requestRef: string): Promise<string> {
    if (this.disposing) {
      return Promise.reject(new Error('Claude execution backend is disposing.'));
    }
    requireOpaqueRef(requestRef, 'Claude auxiliary request reference');
    const abort = new AbortController();
    const task = Promise.resolve().then(
      () => this.context.auxiliaryQueries.execute(requestRef, abort.signal),
    );
    this.auxiliaryTasks.set(abort, task);
    void task.then(
      () => this.auxiliaryTasks.delete(abort),
      () => this.auxiliaryTasks.delete(abort),
    );
    return task;
  }

  async cancelNativeTask(input: {
    readonly executionSessionId: string;
    readonly taskId: string;
  }): Promise<void> {
    if (this.disposing) {
      throw new Error('Claude execution backend is disposing.');
    }
    const session = this.sessions.get(input.executionSessionId);
    if (!session) {
      throw new Error('Claude execution session is not active.');
    }
    await session.stopNativeTask(input.taskId);
  }

  dispose(): Promise<void> {
    if (this.disposalTask) {
      return this.disposalTask;
    }
    this.disposing = true;
    this.disposalTask = this.disposeOnce();
    return this.disposalTask;
  }

  private async disposeOnce(): Promise<void> {
    const auxiliaryTasks = [...this.auxiliaryTasks.entries()];
    for (const [abort] of auxiliaryTasks) {
      abort.abort(new Error('Claude execution backend was disposed.'));
    }
    await Promise.all([...this.sessions.values()].map(session => session.dispose()));
    await Promise.all([...this.interactions.values()].map(async pending => {
      try {
        await this.cancel(pending.interactionId);
      } catch {
        this.failCloseInteraction(pending);
      }
    }));
    this.permissionTasksByNativeRequest.clear();
    this.completedPermissionRequests.length = 0;
    await withTimeout(
      Promise.allSettled(auxiliaryTasks.map(([, task]) => task)),
      this.context.scheduler,
      this.context.controlTimeoutMs ?? 2_000,
    );
    this.auxiliaryTasks.clear();
  }

  private async requestPermission(
    input: {
      readonly toolName: string;
      readonly toolInput: Record<string, unknown>;
      readonly options: ClaudeToolPermissionOptions;
      readonly allowedTools?: readonly string[];
    },
    run: ClaudeExecutionRun,
  ): Promise<PermissionResult> {
    requireNativeId(input.options.requestId, 'Claude permission request id');
    const existing = this.permissionTasksByNativeRequest.get(input.options.requestId);
    if (existing) {
      return existing;
    }
    const task = this.preparePermission(input, run);
    this.permissionTasksByNativeRequest.set(input.options.requestId, task);
    void task.then(
      () => this.rememberCompletedPermission(input.options.requestId),
      () => this.rememberCompletedPermission(input.options.requestId),
    );
    return task;
  }

  private async preparePermission(
    input: {
      readonly toolName: string;
      readonly toolInput: Record<string, unknown>;
      readonly options: ClaudeToolPermissionOptions;
      readonly allowedTools?: readonly string[];
    },
    run: ClaudeExecutionRun,
  ): Promise<PermissionResult> {
    if (run.isTerminal || input.options.signal.aborted) {
      return { behavior: 'deny', message: 'The owning Claude run is no longer active.' };
    }
    const prepared = await withTimeout(
      this.context.interactionBridge.prepare(input),
      this.context.scheduler,
      this.context.controlTimeoutMs ?? 2_000,
    );
    if (!prepared) {
      return { behavior: 'deny', message: 'Claude interaction preparation timed out.' };
    }
    if (prepared.kind === 'resolved') {
      // Answered by policy: no interaction is opened, so nothing has to be
      // shown, settled, or cancelled when the run ends.
      return prepared.result;
    }
    validatePreparedInteraction(prepared);
    if (run.isTerminal || input.options.signal.aborted) {
      const cancelled = await withTimeout(
        prepared.cancel(),
        this.context.scheduler,
        this.context.controlTimeoutMs ?? 2_000,
      );
      return cancelled ?? { behavior: 'deny', message: 'The Claude interaction was cancelled.' };
    }
    const interactionId = this.context.interactionIdFactory();
    return new Promise<PermissionResult>(complete => {
      const pending: PendingInteraction = {
        interactionId,
        run,
        prepared,
        complete,
        settled: false,
      };
      this.interactions.set(interactionId, pending);
      run.openInteraction(interactionId, prepared);
      const cancelOnAbort = (): void => {
        void this.cancel(interactionId).catch(() => {
          this.failCloseInteraction(pending);
        });
      };
      if (input.options.signal.aborted) {
        cancelOnAbort();
      } else {
        input.options.signal.addEventListener('abort', cancelOnAbort, { once: true });
      }
    });
  }

  private settleInteraction(
    pending: PendingInteraction,
    responseId: string,
    result: PermissionResult,
  ): void {
    if (pending.settled) {
      return;
    }
    pending.settled = true;
    this.interactions.delete(pending.interactionId);
    this.settledInteractions.set(pending.interactionId, responseId);
    trimOldestMapEntries(this.settledInteractions, 1024);
    pending.run.resolveInteraction(pending.interactionId, responseId);
    pending.complete(result);
  }

  private async settlePendingInteraction(
    pending: PendingInteraction,
    responseId: string,
    operation: () => Promise<PermissionResult>,
  ): Promise<void> {
    if (pending.settlementTask) {
      if (pending.selectedResponseId !== responseId) {
        throw new Error('Claude interaction is already resolving another response.');
      }
    } else {
      pending.selectedResponseId = responseId;
      const task = (async () => {
        const result = await operation();
        this.settleInteraction(pending, responseId, result);
      })();
      pending.settlementTask = task;
      void task.catch(() => {
        if (!pending.settled && pending.settlementTask === task) {
          pending.selectedResponseId = undefined;
          pending.settlementTask = undefined;
        }
      });
    }
    const completed = await withTimeout(
      pending.settlementTask.then(() => true),
      this.context.scheduler,
      this.context.controlTimeoutMs ?? 2_000,
    );
    if (completed !== true) {
      this.failCloseInteraction(pending);
      throw new Error('Claude interaction settlement did not complete safely.');
    }
  }

  private failCloseInteraction(pending: PendingInteraction): void {
    this.settleInteraction(
      pending,
      pending.prepared.providerResolvedResponseId,
      {
        behavior: 'deny',
        message: 'Claude interaction settlement was not confirmed.',
        interrupt: true,
      },
    );
  }

  private rememberCompletedPermission(requestId: string): void {
    this.completedPermissionRequests.push(requestId);
    while (this.completedPermissionRequests.length > 1024) {
      const oldest = this.completedPermissionRequests.shift();
      if (oldest) {
        this.permissionTasksByNativeRequest.delete(oldest);
      }
    }
  }

  private cancelRunInteractions(run: ClaudeExecutionRun): void {
    for (const pending of this.interactions.values()) {
      if (pending.run !== run || pending.settled) {
        continue;
      }
      void this.cancel(pending.interactionId).catch(() => {
        this.failCloseInteraction(pending);
      });
    }
  }
}

class ClaudeExecutionSession implements ExecutionSession {
  readonly sessionInstanceId: SessionInstanceId;
  private readonly listeners = new Set<(event: ProviderExecutionEvent) => void>();
  private readonly tasks = new Map<string, NativeTaskOwner>();
  private readonly toolUseToTask = new Map<string, string>();
  private readonly pendingTaskParents = new Map<string, string>();
  private readonly liveTaskIds = new Set<string>();
  private readonly backgroundTaskLevelIds = new Set<string>();
  private readonly completedTaskIds = new Set<string>();
  private readonly seenResultMessageIds = new Set<string>();
  private readonly taskFinalizations = new Map<string, NativeTaskFinalization>();
  private activeRun: ClaudeExecutionRun | undefined;
  private preparingRun: ClaudeExecutionRun | undefined;
  private nativeSessionRef: string | undefined;
  private query: ClaudeExecutionQuery | undefined;
  private messageChannel: ClaudeExecutionMessageChannel | undefined;
  private queryGeneration = 0;
  private canCancelQueuedInput = false;
  private querySessionIntent: ClaudeSessionIntent | undefined;
  private queryObservedSessionRef: string | undefined;
  private restartFingerprint: string | undefined;
  private appliedDynamic: ClaudeDynamicExecutionConfig = {};
  private resumeAtOverride: string | undefined;
  private detachedDeliverySequence = 0;
  private queryCreationAbort: AbortController | undefined;
  private controlTask: Promise<ClaudeRewindResult> | undefined;
  private disposalTask: Promise<void> | undefined;
  private disposed = false;
  /** Distinguishes two dialogs the CLI asked without a tool id of their own. */
  private userDialogSequence = 0;

  constructor(
    private readonly config: ExecutionSessionConfig,
    private readonly context: ClaudeExecutionBackendContext,
    private readonly requestPermission: (
      input: {
        readonly toolName: string;
        readonly toolInput: Record<string, unknown>;
        readonly options: ClaudeToolPermissionOptions;
        readonly allowedTools?: readonly string[];
      },
      run: ClaudeExecutionRun,
    ) => Promise<PermissionResult>,
    private readonly onRunTerminal: (run: ClaudeExecutionRun) => void,
    private readonly onDispose: () => void,
  ) {
    this.sessionInstanceId = context.sessionInstanceIdFactory();
    this.nativeSessionRef = config.nativeSessionRef;
  }

  get executionSessionId() {
    return this.config.executionSessionId;
  }

  get activeExecutionRun(): ClaudeExecutionRun | undefined {
    return this.activeRun;
  }

  isAttached(run: ClaudeExecutionRun): boolean {
    return this.activeRun === run && this.query !== undefined && !this.disposed;
  }

  createRun(request: ExecutionRequest): ExecutionRun {
    if (this.disposed) {
      throw new ExecutionDispatchError('Claude execution session is disposed.', true);
    }
    if (this.activeRun || this.preparingRun || this.controlTask) {
      throw new ExecutionDispatchError('Claude execution session already has an active turn.', true);
    }
    let run: ClaudeExecutionRun;
    run = new ClaudeExecutionRun(
      request,
      this.config,
      this.sessionInstanceId,
      this.context,
      this,
      event => this.publish(event),
      (input) => this.requestPermission(input, run),
      () => {
        if (this.activeRun === run) {
          this.activeRun = undefined;
        }
        this.onRunTerminal(run);
      },
    );
    this.activeRun = run;
    run.start();
    return run;
  }

  getSnapshot(): ExecutionSessionSnapshot {
    return {
      executionSessionId: this.config.executionSessionId,
      sessionInstanceId: this.sessionInstanceId,
      ...(this.nativeSessionRef ? { nativeSessionRef: this.nativeSessionRef } : {}),
    };
  }

  subscribe(listener: (event: ProviderExecutionEvent) => void): Unsubscribe {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async prepareRun(
    invocation: ClaudeExecutionInvocation,
    run: ClaudeExecutionRun,
    resumeCheckpoint?: string,
  ): Promise<void> {
    if (this.preparingRun && this.preparingRun !== run) {
      throw new ExecutionDispatchError('Claude execution preparation is already active.', true);
    }
    this.preparingRun = run;
    try {
      const restartRequired = this.query !== undefined
        && (this.restartFingerprint !== invocation.restartFingerprint || resumeCheckpoint !== undefined);
      if ((!this.query || restartRequired) && this.hasLiveNativeTasks()) {
        throw new ExecutionDispatchError(
          'Claude query ownership cannot change while native tasks are active.',
          true,
        );
      }
      if (!this.query || restartRequired) {
        run.setDispatchPhase('query-startup');
        await this.startQuery(invocation, run, resumeCheckpoint);
      }
      await this.applyDynamicUpdates(invocation.dynamic ?? {}, run);
    } finally {
      if (this.preparingRun === run) {
        this.preparingRun = undefined;
      }
    }
  }

  dispatch(message: SDKUserMessage): void {
    if (!this.messageChannel || !this.query) {
      throw new Error('Claude persistent query is not ready.');
    }
    this.messageChannel.enqueue({
      ...message,
      session_id: this.nativeSessionRef ?? message.session_id,
    });
  }

  completeTurn(): void {
    // The execution session admits only one run, so the exact-message channel
    // needs no UI-style queue release or message reconstruction.
  }

  retireQueryAfterRecovery(): Promise<void> | undefined {
    // Late SDK frames need not name their input. Resume on a new query before
    // accepting the next turn, while preserving processes that still own tasks.
    if (this.query && this.hasLiveNativeTasks()) return undefined;
    return this.closeQuery();
  }

  async interrupt(): Promise<void> {
    const query = this.query;
    if (!query) {
      throw new Error('Claude persistent query is not active.');
    }
    const run = this.activeRun;
    const cancelQueued = run?.hasSteeredInput ?? false;
    if (cancelQueued) this.messageChannel?.discardPending();
    try {
      const acknowledged = await withTimeout(
        (cancelQueued ? query.interrupt({ cancelQueued: true }) : query.interrupt()).then(receipt => {
          if (cancelQueued && (!isRecord(receipt) || !Array.isArray(receipt.still_queued)
            || receipt.still_queued.some(id => typeof id === 'string' && run?.ownsPendingInput(id)))) {
            throw new Error('Claude did not confirm cancellation of queued input.');
          }
          return true;
        }),
        this.context.scheduler,
        this.context.controlTimeoutMs ?? 2_000,
      );
      if (acknowledged !== true) {
        throw new Error('Claude interrupt acknowledgement timed out.');
      }
    } catch (error) {
      // An unconfirmed queue must not run behind an indeterminate terminal.
      if (cancelQueued && this.query === query) await this.closeQuery();
      throw error;
    }
  }

  /** Adds input only while the same run and query still own its delivery. */
  async steer(requestRef: string): Promise<boolean> {
    const run = this.activeRun;
    const query = this.query;
    if (!run?.canSteer || !query || !this.messageChannel || this.disposed || !this.canCancelQueuedInput) {
      return false;
    }
    const message = await this.context.requestResolver.resolveSteer(requestRef);
    if (this.disposed || this.activeRun !== run || this.query !== query) return false;
    return run.steer(message);
  }

  async stopNativeTask(taskId: string): Promise<void> {
    requireNativeId(taskId, 'Claude native task id');
    const owner = this.tasks.get(taskId);
    if (!owner || owner.terminal || !this.liveTaskIds.has(taskId)) {
      throw new Error('Claude native task is not owned by this execution session.');
    }
    if (owner.cancellationTask) {
      return owner.cancellationTask;
    }
    const task = this.requestNativeTaskCancellation(owner);
    owner.cancellationTask = task;
    return task;
  }

  private async requestNativeTaskCancellation(owner: NativeTaskOwner): Promise<void> {
    const query = this.query;
    if (!query) {
      throw new Error('Claude persistent query is not active.');
    }
    const acknowledged = await withTimeout(
      query.stopTask(owner.taskId).then(() => true),
      this.context.scheduler,
      this.context.controlTimeoutMs ?? 2_000,
    );
    if (acknowledged !== true) {
      throw new Error('Claude native task cancellation acknowledgement timed out.');
    }
    const terminalStatus = await withTimeout(
      owner.terminalNotification,
      this.context.scheduler,
      this.context.controlTimeoutMs ?? 2_000,
    );
    if (!terminalStatus) {
      throw new Error('Claude native task terminal notification timed out.');
    }
  }

  async reconcileRun(run: ClaudeExecutionRun): Promise<ClaudeReconciliationEvidence> {
    const sessionId = this.nativeSessionRef;
    const nativeRunRef = run.nativeRunRef;
    if (!sessionId || !nativeRunRef) {
      return { kind: 'unknown', effectsPossible: run.dispatchStarted };
    }
    const evidence = await withTimeout(
      this.context.reconciler.reconcile({
        nativeSessionRef: sessionId,
        userMessageId: nativeRunRef,
        singleInput: !run.hasSteeredInput,
      }),
      this.context.scheduler,
      this.context.recoveryTimeoutMs ?? 2_000,
    );
    return evidence ?? { kind: 'unknown', effectsPossible: true };
  }

  async rewind(input: {
    readonly userMessageId: string;
    readonly assistantMessageId: string;
    readonly mode: ClaudeRewindMode;
  }): Promise<ClaudeRewindResult> {
    if (this.disposed || this.controlTask || this.activeRun || this.hasLiveNativeTasks()) {
      return { canRewind: false, error: 'Claude session is not quiescent.' };
    }
    const task = this.performRewind(input);
    this.controlTask = task;
    void task.then(
      () => { if (this.controlTask === task) this.controlTask = undefined; },
      () => { if (this.controlTask === task) this.controlTask = undefined; },
    );
    return task;
  }

  private async performRewind(input: {
    readonly userMessageId: string;
    readonly assistantMessageId: string;
    readonly mode: ClaudeRewindMode;
  }): Promise<ClaudeRewindResult> {
    let filesChanged: readonly string[] | undefined;
    let measured: { insertions?: number; deletions?: number } = {};
    if (input.mode === 'code-and-conversation') {
      if (!this.query) {
        return { canRewind: false, error: 'Claude persistent query is not active.' };
      }
      const preview = await withTimeout(
        this.query.rewindFiles(input.userMessageId, { dryRun: true }),
        this.context.scheduler,
        this.context.controlTimeoutMs ?? 2_000,
      );
      if (!preview) {
        await this.closeQuery();
        return { canRewind: false, error: 'Claude rewind preview timed out.' };
      }
      if (!preview.canRewind) {
        return { canRewind: false, error: preview.error };
      }
      filesChanged = preview.filesChanged;
      measured = {
        ...(typeof preview.insertions === 'number' ? { insertions: preview.insertions } : {}),
        ...(typeof preview.deletions === 'number' ? { deletions: preview.deletions } : {}),
      };
      // Taken between the preview and the apply, which is the only window where
      // what is about to change is known and still unchanged.
      const backup = await this.context.rewindBackup?.create(filesChanged) ?? null;
      try {
        const applied = await withTimeout(
          this.query.rewindFiles(input.userMessageId),
          this.context.scheduler,
          this.context.controlTimeoutMs ?? 2_000,
        );
        if (!applied || !applied.canRewind) {
          await backup?.restore();
          await this.closeQuery();
          return {
            canRewind: false,
            error: applied ? applied.error : 'Claude rewind acknowledgement timed out.',
            ...(filesChanged ? { filesChanged } : {}),
          };
        }
      } catch (error) {
        // A rewind that threw with the files restored is a different fact from
        // one that threw with them half changed, and the caller can only act on
        // the difference if it is said.
        try {
          await backup?.restore();
        } catch {
          await this.closeQuery();
          return {
            canRewind: false,
            error: 'Claude rewind failed and files could not be fully restored.',
            ...(filesChanged ? { filesChanged } : {}),
          };
        }
        await this.closeQuery();
        return {
          canRewind: false,
          error: `Claude rewind failed but files were restored: ${describeError(error)}`,
          ...(filesChanged ? { filesChanged } : {}),
        };
      } finally {
        await backup?.cleanup().catch(() => undefined);
      }
    }
    this.resumeAtOverride = input.assistantMessageId;
    await this.closeQuery();
    return { canRewind: true, ...(filesChanged ? { filesChanged } : {}), ...measured };
  }

  /**
   * Closes the persistent query and its `claude` process, keeping the session.
   *
   * The next turn's `prepareRun` finds no query and starts one that resumes
   * `nativeSessionRef`, which is the same path a plugin reload takes. Declined
   * while anything the process owns is still going — a turn, a control
   * operation, a detached native task — for the reason `prepareRun` refuses a
   * restart then.
   */
  async suspend(): Promise<boolean> {
    if (this.disposed) return true;
    if (this.activeRun || this.preparingRun || this.controlTask
      || this.hasLiveNativeTasks()) {
      return false;
    }
    await this.closeQuery();
    return true;
  }

  dispose(): Promise<void> {
    if (this.disposalTask) {
      return this.disposalTask;
    }
    this.disposed = true;
    this.disposalTask = this.disposeOnce();
    return this.disposalTask;
  }

  private async disposeOnce(): Promise<void> {
    this.queryCreationAbort?.abort();
    try {
      await this.controlTask;
    } catch {
      // The bounded control operation owns its own cleanup path.
    }
    await this.activeRun?.cancel({ code: 'shutdown' });
    const taskFinalizations = [...this.taskFinalizations.values()];
    for (const finalization of taskFinalizations) {
      finalization.abort.abort(new Error('Claude execution session was disposed.'));
    }
    const query = this.query;
    if (query) {
      const taskIds = new Set([...this.liveTaskIds, ...this.backgroundTaskLevelIds]);
      await Promise.all([...taskIds].map(async taskId => {
        try {
          const owner = this.tasks.get(taskId);
          if (owner && !owner.terminal) {
            owner.cancellationTask ??= this.requestNativeTaskCancellation(owner);
            await owner.cancellationTask;
          } else {
            await withTimeout(
              query.stopTask(taskId),
              this.context.scheduler,
              this.context.controlTimeoutMs ?? 2_000,
            );
          }
        } catch {
          // The lifecycle registry retains uncertainty for the owning work in later phases.
        }
      }));
    }
    await withTimeout(
      Promise.allSettled(taskFinalizations.map(finalization => finalization.task)),
      this.context.scheduler,
      Math.max(
        this.context.controlTimeoutMs ?? 2_000,
        this.context.resultCommitTimeoutMs ?? 2_000,
      ),
    );
    this.taskFinalizations.clear();
    await this.closeQuery();
    this.listeners.clear();
    this.onDispose();
  }

  private async startQuery(
    invocation: ClaudeExecutionInvocation,
    run: ClaudeExecutionRun,
    resumeCheckpoint?: string,
  ): Promise<void> {
    let intent = this.resolveSessionIntent(invocation.session);
    if (resumeCheckpoint !== undefined) {
      if (intent.kind === 'new') {
        throw new ExecutionDispatchError('Claude checkpoint requires a native session.', true);
      }
      intent = { ...intent, resumeAt: resumeCheckpoint };
    }
    await this.closeQuery();
    this.completedTaskIds.clear();
    const channel = new ClaudeExecutionMessageChannel();
    const sessionRef = intent.kind === 'new'
      ? undefined
      : intent.kind === 'resume'
        ? intent.sessionId
        : intent.sourceSessionId;
    const creationAbort = new AbortController();
    this.queryCreationAbort = creationAbort;
    const creation = this.context.queryFactory.create({
      startupRef: invocation.startupRef,
      messages: channel,
      ...(sessionRef ? { nativeSessionRef: sessionRef } : {}),
      ...(intent.kind !== 'new' && intent.resumeAt ? { resumeAt: intent.resumeAt } : {}),
      forkSession: intent.kind === 'fork',
      signal: creationAbort.signal,
      canUseTool: (toolName, toolInput, options) => {
        const activeRun = this.activeRun;
        return activeRun && !activeRun.isTerminal
          ? activeRun.requestPermission(toolName, toolInput, options)
          : Promise.resolve({
            behavior: 'deny',
            message: 'No active Claude run owns this permission request.',
          });
      },
      onUserDialog: (request, options) => this.answerUserDialog(request, options),
    });
    const created = await withAbortableTimeout(
      Promise.race([
        creation.then(query => ({ query }), (error: unknown) => ({ error })),
        run.finished.then(() => undefined),
      ]),
      creationAbort,
      this.context.scheduler,
      this.context.preparationTimeoutMs ?? 60_000,
    );
    if (this.queryCreationAbort === creationAbort) {
      this.queryCreationAbort = undefined;
    }
    if (!created || 'error' in created) {
      creationAbort.abort();
      channel.close();
      void creation.then(lateQuery => lateQuery.close(), () => undefined);
      if (created && 'error' in created) throw created.error;
      throw new ExecutionDispatchError('Claude query creation timed out.', true);
    }
    const query = created.query;
    if (this.disposed || this.activeRun !== run || run.isTerminal) {
      channel.close();
      query.close();
      throw new ExecutionDispatchError('Claude execution preparation lost ownership.', true);
    }
    this.query = query;
    this.messageChannel = channel;
    this.querySessionIntent = intent;
    this.queryObservedSessionRef = undefined;
    this.restartFingerprint = invocation.restartFingerprint;
    this.appliedDynamic = {};
    this.queryGeneration += 1;
    const generation = this.queryGeneration;
    query.onConnectionLost(error => this.handleConnectionLost(query, generation, error));
    void this.consume(query, generation);
    this.resumeAtOverride = undefined;
  }

  /**
   * The question the CLI asked through a dialog rather than through a tool.
   *
   * Newer Claude Code sends `AskUserQuestion` as a `request_user_dialog`
   * control request in auto and bypass modes, where `canUseTool` never sees it.
   * Both entry points end at the same place — this run's permission request —
   * so a question looks the same whichever way it arrived, which is the whole
   * point of routing it here rather than answering it separately.
   *
   * Three answers are deliberately **not** settlements. A kind Grimoire never
   * declared belongs to another client on a multi-client session, and
   * `cancelled` would close that client's dialog as if the user had dismissed
   * it. A dialog with no run to own it, likewise. Both return `null`, which
   * skips the transport write and leaves the dialog to whoever can render it
   * or to the CLI's own deadline — and both are logged, because a parked
   * dialog with no record reads as a stall.
   */
  private async answerUserDialog(
    request: {
      readonly dialogKind: string;
      readonly payload: unknown;
      readonly toolUseId?: string;
    },
    options: { readonly signal: AbortSignal },
  ): Promise<unknown> {
    if (request.dialogKind !== CLAUDE_ASK_USER_QUESTION_DIALOG_KIND) {
      this.recordUnansweredUserDialog(request.dialogKind, 'undeclared-kind');
      return null;
    }
    const payload = isRecord(request.payload) ? request.payload : {};
    const permissionResult = isRecord(payload.permissionResult) ? payload.permissionResult : {};
    // The CLI resolves permission before it asks the host to draw, so a denial
    // stays denied: answering the question would upgrade a decision already
    // made against it.
    if (permissionResult.behavior === 'deny') {
      const message = typeof permissionResult.message === 'string'
        ? permissionResult.message
        : undefined;
      return {
        behavior: 'completed',
        result: { behavior: 'deny', ...(message ? { feedback: message } : {}) },
      };
    }
    // Only `questions` travels in the payload; the rest of the tool input is on
    // the permission result and has to be carried back untouched. The payload's
    // copy comes back empty when the CLI could not parse the tool input, so an
    // empty array falls through to the permission result rather than cancelling
    // a question it still has.
    const baseInput = isRecord(permissionResult.updatedInput) ? permissionResult.updatedInput : {};
    const payloadQuestions = Array.isArray(payload.questions) ? payload.questions : null;
    const questions = payloadQuestions?.length ? payloadQuestions : baseInput.questions;
    if (!Array.isArray(questions) || questions.length === 0) {
      return { behavior: 'cancelled' };
    }
    const activeRun = this.activeRun;
    if (!activeRun || activeRun.isTerminal) {
      this.recordUnansweredUserDialog(request.dialogKind, 'no-active-run');
      return null;
    }
    const input = prepareAskUserQuestionInput({ ...baseInput, questions });
    // The dialog carries the tool call's own id where the CLI has one. Where it
    // does not, a counter: `requestId` is what this backend dedupes in-flight
    // permissions by, so two dialogs sharing one would answer each other.
    const toolUseId = request.toolUseId ?? `dialog-${this.userDialogSequence += 1}`;
    const answered = await activeRun.requestPermission('AskUserQuestion', input, {
      requestId: toolUseId,
      signal: options.signal,
      toolUseId,
    });
    if (answered.behavior === 'allow') {
      return {
        behavior: 'completed',
        result: { behavior: 'allow', updatedInput: answered.updatedInput ?? input },
      };
    }
    // A dismissal is a refusal to answer, not a silent cancel: the agent is
    // told so it can carry on rather than wait for a dialog nobody will settle.
    const feedback = typeof answered.message === 'string' && answered.message
      ? answered.message
      : 'User declined to answer.';
    return { behavior: 'completed', result: { behavior: 'deny', feedback } };
  }

  /** A dialog left unanswered on purpose, recorded so it is not read as a stall. */
  private recordUnansweredUserDialog(dialogKind: string, reason: string): void {
    this.context.recordDebugLog?.({
      data: { dialogKind, providerId: 'claude', reason },
      event: 'user_dialog.unanswered',
      level: 'warn',
      scope: 'claude.dialog',
    });
  }

  private resolveSessionIntent(intent: ClaudeSessionIntent | undefined): ClaudeSessionIntent {
    if (intent?.kind === 'fork') {
      return intent;
    }
    const sessionId = intent?.kind === 'resume'
      ? intent.sessionId
      : this.nativeSessionRef;
    const resumeAt = this.resumeAtOverride
      ?? (intent?.kind === 'resume' ? intent.resumeAt : undefined);
    return sessionId
      ? { kind: 'resume', sessionId, ...(resumeAt ? { resumeAt } : {}) }
      : { kind: 'new' };
  }

  private async applyDynamicUpdates(
    next: ClaudeDynamicExecutionConfig,
    run: ClaudeExecutionRun,
  ): Promise<void> {
    const query = this.query;
    if (!query) {
      throw new Error('Claude persistent query is not active.');
    }
    if (next.model !== this.appliedDynamic.model) {
      run.setDispatchPhase('model');
      await this.applyControl(query, run, query.setModel(next.model));
    }
    if (next.permissionMode !== undefined
      && next.permissionMode !== this.appliedDynamic.permissionMode) {
      run.setDispatchPhase('permission-mode');
      await this.applyControl(query, run, query.setPermissionMode(next.permissionMode));
    }
    if (next.effortLevel !== undefined
      && next.effortLevel !== this.appliedDynamic.effortLevel) {
      run.setDispatchPhase('effort');
      await this.applyControl(
        query,
        run,
        query.applyFlagSettings({ effortLevel: next.effortLevel }),
      );
    }
    if (next.mcpServers !== undefined
      && stableStringify(next.mcpServers) !== stableStringify(this.appliedDynamic.mcpServers)) {
      run.setDispatchPhase('mcp');
      await this.applyControl(query, run, query.setMcpServers({ ...next.mcpServers }));
    }
    this.appliedDynamic = copyDynamicConfig(next);
  }

  private async applyControl(
    query: ClaudeExecutionQuery,
    run: ClaudeExecutionRun,
    operation: Promise<unknown>,
  ): Promise<void> {
    const generation = this.queryGeneration;
    const completed = await withTimeout(
      Promise.race([
        operation.then(() => ({ ok: true }), (error: unknown) => ({ error })),
        run.finished.then(() => undefined),
      ]),
      this.context.scheduler,
      this.context.preparationTimeoutMs ?? 60_000,
    );
    if (completed && 'ok' in completed
      && this.isCurrentQuery(query, generation)
      && this.activeRun === run
      && !run.isTerminal) {
      return;
    }
    if (this.isCurrentQuery(query, generation)) {
      await this.closeQuery();
    }
    if (completed && 'error' in completed) throw completed.error;
    throw new ExecutionDispatchError(
      completed ? 'Claude dynamic control update lost ownership.' : 'Claude configuration timed out.',
      true,
    );
  }

  private async consume(query: ClaudeExecutionQuery, generation: number): Promise<void> {
    try {
      for await (const message of query) {
        if (!this.isCurrentQuery(query, generation)) {
          return;
        }
        await this.routeMessage(message);
      }
      if (this.isCurrentQuery(query, generation) && !this.disposed) {
        this.handleConnectionLost(query, generation);
      }
    } catch (error) {
      if (this.isCurrentQuery(query, generation) && !this.disposed) {
        this.handleConnectionLost(
          query,
          generation,
          error instanceof Error ? error : new Error(String(error)),
        );
      }
    }
  }

  private async routeMessage(message: SDKMessage): Promise<void> {
    if ('session_id' in message && typeof message.session_id === 'string') {
      if (message.type === 'system' && message.subtype === 'init') {
        if (!await this.captureNativeSession(message.session_id)) {
          return;
        }
        this.canCancelQueuedInput = message.capabilities?.includes('interrupt_receipt_v1') === true
          && message.capabilities.includes('interrupt_cancel_queued_v1');
      } else if (this.nativeSessionRef && message.session_id !== this.nativeSessionRef) {
        return;
      }
    }
    if (!this.queryObservedSessionRef) {
      if (message.type === 'result') {
        await this.rejectSessionIdentity();
      }
      return;
    }
    if (message.type === 'result') {
      const messageId = typeof message.uuid === 'string' ? message.uuid : '';
      if (messageId) {
        if (this.seenResultMessageIds.has(messageId)) {
          return;
        }
        this.seenResultMessageIds.add(messageId);
        trimOldestSetEntries(this.seenResultMessageIds, 2048);
      }
      this.activeRun?.handleResult(message);
      return;
    }
    // Before anything is read out of it, and before the branches below start
    // consuming messages the surface would never see otherwise: a subagent's
    // tool call, a task notification, the init that names the session. What the
    // renderer draws is the message itself, and the kernel carries it without
    // interpreting it.
    this.activeRun?.presentMessage(message);
    if (message.type === 'system') {
      if (message.subtype === 'task_started') {
        this.handleTaskStarted(message);
        return;
      }
      if (message.subtype === 'task_progress') {
        this.handleTaskProgress(message);
        return;
      }
      if (message.subtype === 'task_updated') {
        this.handleTaskUpdated(message);
        return;
      }
      if (message.subtype === 'task_notification') {
        this.handleTaskNotification(message);
        return;
      }
      if (message.subtype === 'background_tasks_changed') {
        this.handleBackgroundTasksChanged(message);
        return;
      }
    }
    if (message.type === 'assistant' && message.parent_tool_use_id) {
      for (const block of message.message.content) {
        if (block.type === 'tool_use') {
          this.observeSubagentTool(message.parent_tool_use_id, block.id, block.name);
        }
      }
      return;
    }
    if (message.type === 'stream_event'
      && message.parent_tool_use_id
      && message.event.type === 'content_block_start'
      && message.event.content_block.type === 'tool_use') {
      this.observeSubagentTool(
        message.parent_tool_use_id,
        message.event.content_block.id,
        message.event.content_block.name,
      );
      return;
    }
    this.activeRun?.handleMessage(message);
  }

  private async captureNativeSession(sessionId: string): Promise<boolean> {
    requireNativeId(sessionId, 'Claude session id');
    if (this.queryObservedSessionRef) {
      if (this.queryObservedSessionRef === sessionId) {
        return true;
      }
      await this.rejectSessionIdentity();
      return false;
    }
    const intent = this.querySessionIntent;
    const valid = !intent
      || intent.kind === 'new'
      || (intent.kind === 'resume' && sessionId === intent.sessionId)
      || (intent.kind === 'fork' && sessionId !== intent.sourceSessionId);
    if (!valid) {
      await this.rejectSessionIdentity();
      return false;
    }
    this.queryObservedSessionRef = sessionId;
    this.nativeSessionRef = sessionId;
    return true;
  }

  private async rejectSessionIdentity(): Promise<void> {
    await this.closeQuery();
    // The kernel's record of what this session was asked for stays as it is —
    // a refused identity must not adopt the wrong id, and it must not forget
    // the right one either. What changes is that the tab is told, so the
    // *conversation's* binding can be let go.
    this.context.onSessionUnusable?.(String(this.executionSessionId));
    this.activeRun?.handleSessionIdentityMismatch();
  }

  private handleTaskStarted(message: Extract<SDKMessage, {
    type: 'system'; subtype: 'task_started';
  }>): void {
    if (this.tasks.has(message.task_id) || this.completedTaskIds.has(message.task_id)) {
      return;
    }
    const parentTaskId = message.tool_use_id
      ? this.pendingTaskParents.get(message.tool_use_id)
      : undefined;
    const parentOwner = parentTaskId ? this.tasks.get(parentTaskId) : undefined;
    const owningRun = parentOwner?.run ?? this.activeRun;
    if (!owningRun || (owningRun.isTerminal && !parentOwner)) {
      return;
    }
    if (message.tool_use_id) {
      this.pendingTaskParents.delete(message.tool_use_id);
    }
    const owner: NativeTaskOwner = {
      taskId: message.task_id,
      run: owningRun,
      runId: owningRun.runId,
      turnId: owningRun.nativeRunRef ?? String(owningRun.runId),
      ...(message.tool_use_id ? { toolUseId: message.tool_use_id } : {}),
      ...(parentTaskId ? { parentTaskId } : {}),
      ...createTerminalNotification(),
      terminal: false,
    };
    this.tasks.set(message.task_id, owner);
    this.liveTaskIds.add(message.task_id);
    if (message.tool_use_id) {
      this.toolUseToTask.set(message.tool_use_id, message.task_id);
    }
    this.emitTask(owner, {
      kind: 'native-agent-observed',
      nativeAgentKey: message.task_id,
      ...(parentTaskId ? { parentNativeAgentKey: parentTaskId } : {}),
    });
    this.emitTask(owner, {
      kind: 'native-agent-status',
      nativeAgentKey: message.task_id,
      status: 'running',
    });
  }

  private handleTaskProgress(message: Extract<SDKMessage, {
    type: 'system'; subtype: 'task_progress';
  }>): void {
    const owner = this.tasks.get(message.task_id);
    if (!owner || owner.terminal) {
      return;
    }
    this.emitTask(owner, {
      kind: 'progress',
      progressId: message.task_id,
      completed: message.usage.tool_uses,
    });
  }

  private handleTaskUpdated(message: Extract<SDKMessage, {
    type: 'system'; subtype: 'task_updated';
  }>): void {
    const owner = this.tasks.get(message.task_id);
    if (!owner || owner.terminal || !message.patch.status) {
      return;
    }
    const status = message.patch.status;
    this.emitTask(owner, {
      kind: 'native-agent-status',
      nativeAgentKey: message.task_id,
      status: status === 'completed'
        ? 'completed'
        : status === 'failed' || status === 'killed'
          ? 'failed'
          : status === 'paused'
            ? 'waiting'
            : 'running',
    });
  }

  private handleBackgroundTasksChanged(message: Extract<SDKMessage, {
    type: 'system'; subtype: 'background_tasks_changed';
  }>): void {
    this.backgroundTaskLevelIds.clear();
    for (const task of message.tasks) {
      this.backgroundTaskLevelIds.add(task.task_id);
    }
  }

  private hasLiveNativeTasks(): boolean {
    return this.liveTaskIds.size > 0
      || this.backgroundTaskLevelIds.size > 0
      || this.taskFinalizations.size > 0;
  }

  private handleTaskNotification(message: Extract<SDKMessage, {
    type: 'system'; subtype: 'task_notification';
  }>): void {
    if (this.completedTaskIds.has(message.task_id)) {
      return;
    }
    const owner = this.tasks.get(message.task_id);
    if (!owner || owner.terminal) {
      return;
    }
    owner.terminal = true;
    owner.resolveTerminalNotification(message.status);
    this.completedTaskIds.add(message.task_id);
    trimOldestSetEntries(this.completedTaskIds, 2048);
    this.liveTaskIds.delete(message.task_id);
    this.backgroundTaskLevelIds.delete(message.task_id);
    for (const [toolUseId, taskId] of this.toolUseToTask) {
      if (taskId === message.task_id) {
        this.toolUseToTask.delete(toolUseId);
      }
    }
    this.removePendingChildren(message.task_id);
    const abort = new AbortController();
    const task = this.finalizeTaskNotification(message, owner, abort.signal);
    this.taskFinalizations.set(message.task_id, { abort, task });
    void task.then(
      () => this.taskFinalizations.delete(message.task_id),
      () => this.taskFinalizations.delete(message.task_id),
    );
  }

  private async finalizeTaskNotification(
    message: Extract<SDKMessage, { type: 'system'; subtype: 'task_notification' }>,
    owner: NativeTaskOwner,
    signal: AbortSignal,
  ): Promise<void> {
    try {
      if (message.status === 'completed') {
        const output = await this.loadTaskResult(message, this.nativeSessionRef, signal);
        if (signal.aborted || this.disposed) {
          return;
        }
      if (output) {
        const result = await owner.run.storeExternalResult(
          output,
          'native-agent',
          message.task_id,
          this.context.maxTaskResultBytes ?? 1024 * 1024,
        );
          if (result && !signal.aborted && !this.disposed) {
          this.emitTask(owner, {
            kind: 'native-agent-result',
            nativeAgentKey: message.task_id,
            result,
          });
        }
      }
        if (signal.aborted || this.disposed) {
          return;
        }
      this.emitTask(owner, {
        kind: 'native-agent-status',
        nativeAgentKey: message.task_id,
        status: 'completed',
      });
      } else if (!signal.aborted && !this.disposed) {
        this.emitTask(owner, {
          kind: 'native-agent-status',
          nativeAgentKey: message.task_id,
          status: message.status === 'stopped' ? 'closed' : 'failed',
        });
      }
    } finally {
      this.tasks.delete(message.task_id);
    }
  }

  private async loadTaskResult(message: Extract<SDKMessage, {
    type: 'system'; subtype: 'task_notification';
  }>, sessionId: string | undefined, signal: AbortSignal): Promise<string> {
    if (sessionId && message.output_file) {
      const abort = new AbortController();
      const forwardAbort = () => abort.abort(signal.reason);
      signal.addEventListener('abort', forwardAbort, { once: true });
      try {
        const output = await withAbortableTimeout(
          this.context.taskResultLoader.load({
            nativeSessionRef: sessionId,
            taskId: message.task_id,
            outputFile: message.output_file,
            maxBytes: this.context.maxTaskResultBytes ?? 1024 * 1024,
            signal: abort.signal,
          }),
          abort,
          this.context.scheduler,
          this.context.taskResultLoadTimeoutMs ?? 2_000,
        );
        if (output?.trim()) {
          return output.trim();
        }
      } catch {
        // The SDK summary is the bounded fallback when sidecar hydration fails.
      } finally {
        signal.removeEventListener('abort', forwardAbort);
      }
    }
    return signal.aborted ? '' : message.summary.trim();
  }

  observeSubagentTool(parentToolUseId: string, toolCallId: string, toolName?: string): void {
    const taskId = this.toolUseToTask.get(parentToolUseId);
    const owner = taskId ? this.tasks.get(taskId) : undefined;
    if (owner && !owner.terminal) {
      if (toolName === 'Task' && taskId) {
        this.pendingTaskParents.set(toolCallId, taskId);
      }
      this.emitTask(owner, { kind: 'tool-activity', toolCallId });
    }
  }

  private removePendingChildren(parentTaskId: string): void {
    for (const [toolUseId, taskId] of this.pendingTaskParents) {
      if (taskId === parentTaskId) {
        this.pendingTaskParents.delete(toolUseId);
      }
    }
  }

  private emitTask(owner: NativeTaskOwner, event: ExecutionEvent): void {
    const scope: ExecutionEventScope = {
      kind: 'agent',
      runId: owner.runId,
      agentInstanceId: owner.taskId,
      agentRunId: owner.taskId,
    };
    if (!owner.run.isTerminal) {
      owner.run.emitScoped(scope, event);
      return;
    }
    const delivery: ProviderExecutionEvent = {
      backendId: CLAUDE_EXECUTION_DESCRIPTOR.backendId,
      backendGeneration: this.config.backendGeneration,
      executionSessionId: this.config.executionSessionId,
      sessionInstanceId: this.sessionInstanceId,
      deliveryId: `${owner.runId}:detached:${++this.detachedDeliverySequence}`,
      occurredAt: (this.context.now ?? Date.now)(),
      scope,
      event,
    };
    this.publish(delivery);
  }

  private publish(event: ProviderExecutionEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  private handleConnectionLost(
    query: ClaudeExecutionQuery,
    generation: number,
    error?: Error,
  ): void {
    if (!this.isCurrentQuery(query, generation)) {
      return;
    }
    if (error) {
      this.context.reportConnectionLost?.(error);
    }
    this.query = undefined;
    this.queryGeneration += 1;
    this.querySessionIntent = undefined;
    this.queryObservedSessionRef = undefined;
    this.messageChannel?.close();
    this.messageChannel = undefined;
    this.restartFingerprint = undefined;
    this.backgroundTaskLevelIds.clear();
    query.close();
    this.activeRun?.handleConnectionLost();
  }

  private async closeQuery(): Promise<void> {
    const query = this.query;
    this.query = undefined;
    this.queryGeneration += 1;
    this.canCancelQueuedInput = false;
    this.restartFingerprint = undefined;
    this.querySessionIntent = undefined;
    this.queryObservedSessionRef = undefined;
    this.appliedDynamic = {};
    this.backgroundTaskLevelIds.clear();
    this.messageChannel?.close();
    this.messageChannel = undefined;
    if (query) {
      query.close();
    }
  }

  private isCurrentQuery(query: ClaudeExecutionQuery, generation: number): boolean {
    return this.query === query && this.queryGeneration === generation;
  }
}

class ClaudeExecutionRun implements ExecutionRun {
  private dispatchPhase: ClaudeDispatchPhase = 'request';
  readonly events: AsyncIterable<ProviderExecutionEvent>;
  private readonly queue = new ExecutionEventQueue<ProviderExecutionEvent>();
  private readonly resultCommitAborts = new Set<AbortController>();
  private readonly seenMessageIds = new Set<string>();
  private readonly presentedMessageIds = new Set<string>();
  private terminal = false;
  private cancellation: CancellationReason | undefined;
  private nativeUserMessageId: string | undefined;
  private readonly pendingInputIds = new Set<string>();
  private unmatchedResults = 0;
  private readonly resultParts: string[] = [];
  private resultBytes = 0;
  private steered = false;
  private completionFailure: RunTerminalReason | undefined;
  private allowedTools: readonly string[] | undefined;
  private dispatched = false;
  private timeoutTriggered = false;
  private providerCompletionObserved = false;
  private completionTask: Promise<void> | undefined;
  private terminalEvidence?: RunTerminal;
  private committedResult?: ResultRef;
  private terminationTask: Promise<void> | undefined;
  private timeoutHandle: unknown;
  private absoluteTimeoutHandle: unknown;
  private historyProbe: unknown;
  private deliverySequence = 0;
  private resolveFinished!: () => void;
  readonly finished: Promise<void>;
  private preparation: Promise<void> | undefined;

  constructor(
    private readonly request: ExecutionRequest,
    private readonly config: ExecutionSessionConfig,
    private readonly sessionInstanceId: SessionInstanceId,
    private readonly context: ClaudeExecutionBackendContext,
    private readonly session: ClaudeExecutionSession,
    private readonly publish: (event: ProviderExecutionEvent) => void,
    private readonly permissionRequester: (input: {
      readonly toolName: string;
      readonly toolInput: Record<string, unknown>;
      readonly options: ClaudeToolPermissionOptions;
      readonly allowedTools?: readonly string[];
    }) => Promise<PermissionResult>,
    private readonly onTerminal: () => void,
  ) {
    this.events = this.queue;
    this.finished = new Promise(resolve => { this.resolveFinished = resolve; });
  }

  get runId(): RunId {
    return this.request.runId;
  }

  get nativeRunRef(): string | undefined {
    return this.nativeUserMessageId;
  }

  get completionEvidence(): Promise<RunRecoveryEvidence> | undefined {
    return this.completionTask?.then(() => this.terminalEvidence
      ? { kind: 'terminal', terminal: this.terminalEvidence }
      : { kind: 'unknown', effectsPossible: true });
  }

  get isTerminal(): boolean {
    return this.terminal;
  }

  get dispatchStarted(): boolean {
    return this.dispatched;
  }

  get hasSteeredInput(): boolean {
    return this.steered;
  }

  get canSteer(): boolean {
    // SDK result correlation lists hold at most 64 UUIDs. Decline overflow so
    // the controller keeps it in its own queue instead of losing ownership.
    return this.dispatched && !this.terminal && !this.cancellation && !this.timeoutTriggered
      && !this.providerCompletionObserved && this.pendingInputIds.size < 64;
  }

  ownsPendingInput(uuid: string): boolean {
    return this.pendingInputIds.has(uuid);
  }

  steer(message: SDKUserMessage): boolean {
    if (!this.canSteer) return false;
    const uuid = message.uuid ?? '';
    requireNativeId(uuid, 'Claude steered message id');
    if (this.pendingInputIds.has(uuid)) return false;
    this.pendingInputIds.add(uuid);
    try {
      this.session.dispatch(message);
    } catch (error) {
      this.pendingInputIds.delete(uuid);
      throw error;
    }
    this.steered = true;
    return true;
  }

  start(): void {
    void this.execute();
  }

  async cancel(reason: CancellationReason = { code: 'user' }): Promise<void> {
    if (this.terminal) {
      return;
    }
    this.cancellation ??= reason;
    if (this.providerCompletionObserved) {
      await this.completionTask;
      await this.finished;
      return;
    }
    if (!this.dispatched) {
      this.finish('cancelled', 'cancellation-confirmed', true);
      // Finishing releases preparation waits; let them relinquish query ownership before retry.
      await this.preparation?.catch(() => undefined);
      return;
    }
    await this.requestTermination();
    await this.finished;
  }

  /**
   * Forwards the message the surface renders, exactly as the SDK sent it.
   *
   * The backend was harvested before the kernel had a content channel, so it
   * reported facts about a turn — a tool started, a thought happened — and the
   * answer's text, and nothing a tool card, a plan or a task could be drawn
   * from. This is that channel: opaque to core, normalized by the provider's
   * own presenter, which is the same code the legacy runtime rendered with.
   *
   * Deduplicated against its own set: `handleMessage` keeps one for the facts
   * it derives, and sharing it would make the first reader hide the message
   * from the second.
   */
  presentMessage(message: SDKMessage): void {
    if (this.terminal) {
      return;
    }
    const uuid = 'uuid' in message && typeof message.uuid === 'string' ? message.uuid : undefined;
    if (uuid) {
      if (this.presentedMessageIds.has(uuid)) {
        return;
      }
      this.presentedMessageIds.add(uuid);
      trimOldestSetEntries(this.presentedMessageIds, 2048);
    }
    this.emit({ kind: 'provider-content', payload: message });
  }

  handleMessage(message: SDKMessage): void {
    if (this.terminal || this.isDuplicate(message)) {
      return;
    }
    if (message.type === 'assistant') {
      if (message.parent_tool_use_id) {
        for (const block of message.message.content) {
          if (block.type === 'tool_use') {
            this.session.observeSubagentTool(message.parent_tool_use_id, block.id, block.name);
          }
        }
      } else if (message.error) {
        this.emit({ kind: 'tool-activity', toolCallId: `assistant-error:${message.uuid}` });
      } else {
        this.emit({ kind: 'thinking-activity' });
        if (message.message.stop_reason === 'end_turn' && !this.steered && this.historyProbe === undefined) {
          // Give the normal SDK result priority. A Stop hook can still request continuation.
          this.historyProbe = this.context.scheduler.setTimeout(() => {
            this.historyProbe = undefined;
            void this.probeHistory();
          }, 2_000);
        }
      }
      return;
    }
    if (message.type === 'stream_event') {
      const event = message.event;
      if (event.type === 'content_block_start' && event.content_block.type === 'tool_use') {
        if (message.parent_tool_use_id) {
          this.session.observeSubagentTool(
            message.parent_tool_use_id,
            event.content_block.id,
            event.content_block.name,
          );
        } else {
          this.emit({ kind: 'tool-activity', toolCallId: event.content_block.id });
        }
      } else if (event.type === 'content_block_delta' && !message.parent_tool_use_id) {
        // The SDK reports the answer twice: as deltas here and whole in the
        // final result message. The result stays the durable copy; these are
        // what let a turn be read while it is still running. Subagent deltas
        // are excluded — a nested agent's text is not the conversation's.
        const delta = event.delta;
        if (delta.type === 'text_delta') {
          this.emit({ kind: 'output-delta', channel: 'assistant', text: delta.text });
        } else if (delta.type === 'thinking_delta') {
          this.emit({ kind: 'output-delta', channel: 'reasoning', text: delta.thinking });
        } else {
          this.emit({ kind: 'thinking-activity' });
        }
      } else if (!message.parent_tool_use_id) {
        this.emit({ kind: 'thinking-activity' });
      }
      return;
    }
  }

  handleResult(message: Extract<SDKMessage, { type: 'result' }>): void {
    if (this.terminal || this.completionTask || this.cancellation || this.timeoutTriggered) {
      return;
    }
    const userMessageId = 'user_message_uuid' in message
      && typeof message.user_message_uuid === 'string'
      ? message.user_message_uuid.trim()
      : '';
    const ids = new Set([
      ...(userMessageId ? [userMessageId] : []),
      ...(message.user_message_uuids ?? []),
    ]);
    if (ids.size === 0) {
      this.presentMessage(message);
      this.handleUncorrelatedResult();
      return;
    }
    const consumed = [...this.pendingInputIds].filter(id => ids.has(id));
    if (consumed.length === 0) {
      // A late result from another turn must not reset this turn's UI or silence timer.
      this.unmatchedResults++;
      return;
    }
    this.presentMessage(message);
    for (const id of consumed) this.pendingInputIds.delete(id);
    if (message.subtype === 'success' && !message.is_error) {
      const output = message.result.trim();
      if (output) {
        this.resultBytes += Buffer.byteLength(output, 'utf8') + (this.resultParts.length ? 2 : 0);
        if (this.resultBytes > (this.context.maxResultBytes ?? 1024 * 1024)) {
          this.completionFailure = 'output-limit';
        } else {
          this.resultParts.push(output);
        }
      }
      if (!this.completionFailure && this.pendingInputIds.size > 0) {
        // A native result need not end the kernel run: an accepted follow-up
        // still owns its permissions, timers, output and process lifetime.
        this.emit({ kind: 'provider-content', payload: { type: 'grimoire_turn_boundary' } });
        if (output) this.emit({ kind: 'output-delta', channel: 'assistant', text: '\n\n' });
        return;
      }
    }
    this.beginProviderCompletion(message);
  }

  handleConnectionLost(): void {
    if (this.terminal || this.providerCompletionObserved || this.timeoutTriggered || this.cancellation) {
      return;
    }
    this.emit({ kind: 'connection-lost' });
    this.providerCompletionObserved = true;
    this.clearRunTimeouts();
    this.completionTask = this.reconcileSafely();
  }

  handleSessionIdentityMismatch(): void {
    if (this.terminal) {
      return;
    }
    this.finish(
      this.dispatched ? 'indeterminate' : 'invalidated',
      this.dispatched ? 'effects-unknown' : 'pre-dispatch-rejected',
      !this.dispatched,
    );
  }

  openInteraction(interactionId: InteractionId, prepared: ClaudePreparedInteraction): void {
    if (this.terminal) {
      return;
    }
    this.emit({
      kind: 'interaction-opened',
      interaction: {
        interactionId,
        runId: this.request.runId,
        kind: prepared.kind,
        presentationRef: prepared.presentationRef,
        responseIds: prepared.responseIds,
      },
    });
  }

  resolveInteraction(interactionId: InteractionId, responseId: string): void {
    if (!this.terminal) {
      this.emit({ kind: 'interaction-resolved', interactionId, responseId });
    }
  }

  requestPermission(
    toolName: string,
    toolInput: Record<string, unknown>,
    options: ClaudeToolPermissionOptions,
  ): Promise<PermissionResult> {
    if (!this.dispatched || this.terminal) {
      return Promise.resolve({
        behavior: 'deny',
        message: 'The Claude run has not established dispatch ownership.',
      });
    }
    const allowedTools = this.allowedTools;
    if (allowedTools && !allowedTools.includes(toolName)) {
      return Promise.resolve({
        behavior: 'deny',
        message: `Tool "${toolName}" is outside the prepared Claude run policy.`,
      });
    }
    return this.permissionRequester({ toolName, toolInput, options, allowedTools });
  }

  emitScoped(scope: ExecutionEventScope, event: ExecutionEvent): void {
    this.emit(event, scope);
  }

  storeExternalResult(
    output: string,
    source: 'native-agent',
    nativeAgentKey: string,
    maxBytes: number,
  ): Promise<ResultRef | undefined> {
    return this.storeResult(output, source, maxBytes, nativeAgentKey, true);
  }

  setDispatchPhase(phase: ClaudeDispatchPhase): void {
    this.dispatchPhase = phase;
  }

  private reportDispatchFailure(error: unknown): void {
    this.context.recordDebugLog?.({
      scope: 'claude',
      event: 'execution.dispatch.failed',
      level: 'error',
      data: { phase: this.dispatchPhase },
      error,
    });
    // Only a fixed phase enters the content stream; raw errors stay in sanitized debug logs.
    this.emit({
      kind: 'provider-content',
      payload: { type: 'grimoire_dispatch_error', phase: this.dispatchPhase },
    });
  }

  private async execute(): Promise<void> {
    let invocation: ClaudeExecutionInvocation;
    try {
      invocation = await this.context.requestResolver.resolve(this.request.requestRef);
      validateInvocation(invocation);
      this.nativeUserMessageId = invocation.message.uuid;
      this.pendingInputIds.add(invocation.message.uuid!);
      this.allowedTools = invocation.allowedTools ? [...invocation.allowedTools] : undefined;
    } catch (error) {
      if (!this.terminal) {
        if (!this.cancellation) this.reportDispatchFailure(error);
        this.finish(
          this.cancellation ? 'cancelled' : 'invalidated',
          this.cancellation ? 'cancellation-confirmed' : 'pre-dispatch-rejected',
          true,
        );
      }
      return;
    }
    if (this.terminal || this.cancellation) {
      if (!this.terminal) {
        this.finish('cancelled', 'cancellation-confirmed', true);
      }
      return;
    }
    try {
      this.preparation = this.session.prepareRun(invocation, this, this.request.resumeCheckpoint);
      await this.preparation;
      if (this.terminal || this.cancellation) {
        if (!this.terminal) {
          this.finish('cancelled', 'cancellation-confirmed', true);
        }
        return;
      }
      this.setDispatchPhase('dispatch');
      this.dispatched = true;
      this.session.dispatch(invocation.message);
      this.emit({ kind: 'run-started' });
      this.armInactivityTimeout();
      const ceilingMs = this.context.runAbsoluteTimeoutMs?.() ?? 30 * 60_000;
      if (ceilingMs > 0) {
        this.absoluteTimeoutHandle = this.context.scheduler.setTimeout(
          () => this.onTimeout('absolute'), ceilingMs,
        );
      }
    } catch (error) {
      if (this.terminal) {
        return;
      }
      this.reportDispatchFailure(error);
      const sideEffectFree = !this.dispatched
        || (error instanceof ExecutionDispatchError && error.sideEffectFree);
      this.finish(
        sideEffectFree ? 'invalidated' : 'indeterminate',
        sideEffectFree ? 'pre-dispatch-rejected' : 'dispatch-unknown',
        sideEffectFree,
      );
    }
  }

  private async completeFromResult(
    message: Extract<SDKMessage, { type: 'result' }>,
  ): Promise<void> {
    if (this.terminal) {
      return;
    }
    this.session.completeTurn();
    if (message.subtype !== 'success' || message.is_error || this.completionFailure) {
      if (this.pendingInputIds.size > 0) {
        try {
          await this.session.interrupt();
        } catch {
          await this.reconcileSafely();
          return;
        }
      }
      this.finish('failed', this.completionFailure ?? 'provider-failure');
      return;
    }
    const output = this.resultParts.join('\n\n');
    if (!output) {
      this.finish(
        this.request.resultExpectation === 'required' ? 'failed' : 'succeeded',
        this.request.resultExpectation === 'required' ? 'missing-required-result' : 'completed',
      );
      return;
    }
    const result = await this.storeResult(
      output,
      'assistant',
      this.context.maxResultBytes ?? 1024 * 1024,
    );
    if (result && !this.terminal) {
      this.emit({ kind: 'result', result });
      this.finish('succeeded', 'completed');
    }
  }

  private beginProviderCompletion(
    message: Extract<SDKMessage, { type: 'result' }>,
  ): void {
    if (this.terminal || this.completionTask || this.cancellation || this.timeoutTriggered) {
      return;
    }
    this.providerCompletionObserved = true;
    this.clearRunTimeouts();
    this.completionTask = this.completeFromResult(message);
  }

  private handleUncorrelatedResult(): void {
    if (this.terminal || this.completionTask || this.cancellation || this.timeoutTriggered) {
      return;
    }
    this.providerCompletionObserved = true;
    this.clearRunTimeouts();
    this.completionTask = (async () => {
      if (this.steered) {
        try {
          await this.session.interrupt();
        } catch {
          // Recovery, rather than a successful terminal, owns uncertainty.
        }
      }
      await this.reconcileSafely();
    })();
  }

  private async storeResult(
    output: string,
    source: 'assistant' | 'native-agent',
    maxBytes: number,
    nativeAgentKey?: string,
    allowAfterTerminal = false,
  ): Promise<ResultRef | undefined> {
    if (this.terminal && !allowAfterTerminal) {
      return undefined;
    }
    if (Buffer.byteLength(output, 'utf8') > maxBytes) {
      if (!this.terminal) {
        this.finish('failed', 'output-limit');
      }
      return undefined;
    }
    const abort = new AbortController();
    this.resultCommitAborts.add(abort);
    const settlement = await settleResultCommit(
      Promise.resolve().then(() => this.context.resultSink.storeResult({
        runId: this.request.runId,
        output,
        source,
        ...(nativeAgentKey ? { nativeAgentKey } : {}),
        signal: abort.signal,
      })),
      abort,
      this.context.scheduler,
      this.context.resultCommitTimeoutMs ?? 2_000,
    );
    this.resultCommitAborts.delete(abort);
    if (settlement.kind === 'committed') {
      return settlement.result;
    }
    if (!this.terminal) {
      this.finish(
        settlement.kind === 'unknown' ? 'indeterminate' : 'failed',
        settlement.kind === 'unknown' ? 'effects-unknown' : 'provider-failure',
      );
    }
    return undefined;
  }

  private requestTermination(): Promise<void> {
    if (this.terminationTask) {
      return this.terminationTask;
    }
    this.terminationTask = this.terminate();
    return this.terminationTask;
  }

  private async terminate(): Promise<void> {
    try {
      await this.session.interrupt();
      if (this.terminal) {
        return;
      }
      if (this.timeoutTriggered) {
        this.finish('failed', 'timeout');
      } else {
        this.emit({ kind: 'cancellation-acknowledged' });
        this.finish('cancelled', 'cancellation-confirmed');
      }
    } catch {
      await this.reconcileSafely();
    }
  }

  private async reconcileSafely(): Promise<void> {
    if (this.terminal) {
      return;
    }
    this.emit({ kind: 'recovery-started' });
    let evidence: ClaudeReconciliationEvidence;
    try {
      evidence = await this.session.reconcileRun(this);
    } catch {
      evidence = { kind: 'unknown', effectsPossible: true };
    }
    if (this.terminal) {
      return;
    }
    if (evidence.kind === 'answer') {
      if (!this.steered && !this.cancellation && !this.timeoutTriggered
        && await this.completeFromHistory(evidence.answer)) return;
      evidence = { kind: 'unknown', effectsPossible: true };
    }
    if (evidence.kind === 'terminal') {
      if (evidence.terminal.resultRef) {
        this.emit({ kind: 'result', result: evidence.terminal.resultRef });
      }
      this.finish(evidence.terminal.kind, evidence.terminal.reason);
      return;
    }
    this.finish(
      evidence.effectsPossible ? 'indeterminate' : 'interrupted',
      this.cancellation
        ? 'cancellation-unknown'
        : evidence.effectsPossible
          ? 'effects-unknown'
          : 'recovery-exhausted-safe',
    );
  }

  /** A missing result can leave the query open even after the transcript was flushed. */
  private async probeHistory(): Promise<void> {
    if (!this.canSteer || this.steered) return;
    const evidence = await this.session.reconcileRun(this).catch(() => undefined);
    if (evidence?.kind === 'answer' && this.canSteer && !this.steered) {
      await this.completeFromHistory(evidence.answer);
    }
  }

  private async completeFromHistory(answer: ClaudeTranscriptAnswer): Promise<boolean> {
    const retired = this.session.retireQueryAfterRecovery();
    if (!retired) return false;
    this.providerCompletionObserved = true;
    this.clearRunTimeouts();
    this.completionTask = retired.then(() => this.commitHistoryAnswer(answer)).catch(() => {
      this.finish('indeterminate', 'effects-unknown');
    });
    await this.completionTask;
    return true;
  }

  private async commitHistoryAnswer(answer: ClaudeTranscriptAnswer): Promise<void> {
    const result = await this.storeResult(answer.text, 'assistant', this.context.maxResultBytes ?? 1024 * 1024);
    if (result && !this.terminal) {
      this.emit({ kind: 'provider-content', payload: { type: 'grimoire_recovered_answer', ...answer } });
      this.emit({ kind: 'result', result });
      this.finish('succeeded', 'completed');
    }
  }

  private isDuplicate(message: SDKMessage): boolean {
    const uuid = 'uuid' in message && typeof message.uuid === 'string' ? message.uuid : undefined;
    if (!uuid) {
      return false;
    }
    if (this.seenMessageIds.has(uuid)) {
      return true;
    }
    this.seenMessageIds.add(uuid);
    return false;
  }

  /**
   * (Re)starts the silence window. Called for every event the run produces, so
   * a turn that keeps talking keeps living.
   */
  private armInactivityTimeout(): void {
    if (this.terminal || this.providerCompletionObserved) {
      return;
    }
    if (this.timeoutHandle !== undefined) {
      this.context.scheduler.clearTimeout(this.timeoutHandle);
    }
    this.timeoutHandle = this.context.scheduler.setTimeout(
      () => this.onTimeout('inactivity'), this.context.runTimeoutMs ?? 10 * 60_000,
    );
  }

  private onTimeout(reason: 'absolute' | 'inactivity'): void {
    if (this.terminal || this.providerCompletionObserved || this.timeoutTriggered) return;
    this.timeoutTriggered = true;
    this.context.recordDebugLog?.({
      scope: 'claude', event: 'execution.timeout', level: 'warn',
      data: { reason, unmatchedResults: this.unmatchedResults, pendingCount: this.pendingInputIds.size },
    });
    void this.recoverAtTimeout();
  }

  private async recoverAtTimeout(): Promise<void> {
    if (!this.steered && !this.cancellation) {
      const evidence = await this.session.reconcileRun(this).catch(() => undefined);
      if (this.terminal) return;
      if (evidence?.kind === 'answer' && !this.cancellation
        && await this.completeFromHistory(evidence.answer)) return;
    }
    await this.requestTermination();
  }

  private clearRunTimeouts(): void {
    if (this.historyProbe !== undefined) {
      this.context.scheduler.clearTimeout(this.historyProbe);
      this.historyProbe = undefined;
    }
    if (this.timeoutHandle !== undefined) {
      this.context.scheduler.clearTimeout(this.timeoutHandle);
      this.timeoutHandle = undefined;
    }
    if (this.absoluteTimeoutHandle !== undefined) {
      this.context.scheduler.clearTimeout(this.absoluteTimeoutHandle);
      this.absoluteTimeoutHandle = undefined;
    }
  }

  private emit(event: ExecutionEvent, scope?: ExecutionEventScope): void {
    if (event.kind === 'result') this.committedResult = event.result;
    this.armInactivityTimeout();
    const delivery: ProviderExecutionEvent = {
      backendId: CLAUDE_EXECUTION_DESCRIPTOR.backendId,
      backendGeneration: this.config.backendGeneration,
      executionSessionId: this.config.executionSessionId,
      sessionInstanceId: this.sessionInstanceId,
      deliveryId: `${this.request.runId}:${++this.deliverySequence}`,
      occurredAt: (this.context.now ?? Date.now)(),
      scope: scope ?? {
        kind: 'run',
        runId: this.request.runId,
        ...(this.nativeUserMessageId ? { nativeRunRef: this.nativeUserMessageId } : {}),
      },
      event,
    };
    this.queue.push(delivery);
    this.publish(delivery);
  }

  private finish(
    terminal: RunTerminalKind,
    reason: RunTerminalReason,
    sideEffectFree = false,
  ): void {
    if (this.terminal) {
      return;
    }
    this.terminal = true;
    this.terminalEvidence = {
      kind: terminal, reason, occurredAt: (this.context.now ?? Date.now)(),
      ...(this.committedResult ? { resultRef: this.committedResult } : {}),
    };
    this.clearRunTimeouts();
    for (const abort of this.resultCommitAborts) {
      abort.abort();
    }
    this.emit({
      kind: 'terminal',
      terminal,
      reason,
      ...(sideEffectFree ? { sideEffectFree: true } : {}),
    });
    this.queue.close();
    this.onTerminal();
    this.resolveFinished();
  }
}

function validateInvocation(invocation: ClaudeExecutionInvocation): void {
  requireOpaqueRef(invocation.startupRef, 'Claude startup reference');
  if (!invocation.restartFingerprint.trim() || invocation.restartFingerprint.length > 512) {
    throw new Error('Claude restart fingerprint is invalid.');
  }
  requireNativeId(invocation.message.uuid ?? '', 'Claude user message id');
  if (invocation.session?.kind === 'resume') {
    requireNativeId(invocation.session.sessionId, 'Claude resume session id');
  } else if (invocation.session?.kind === 'fork') {
    requireNativeId(invocation.session.sourceSessionId, 'Claude fork session id');
    requireNativeId(invocation.session.resumeAt, 'Claude fork checkpoint id');
  }
}

function validatePreparedInteraction(prepared: ClaudePreparedInteraction): void {
  requireOpaqueRef(prepared.presentationRef, 'Claude interaction presentation');
  if (prepared.responseIds.length === 0
    || !prepared.responseIds.includes(prepared.providerResolvedResponseId)) {
    throw new Error('Claude interaction responses are invalid.');
  }
  for (const responseId of prepared.responseIds) {
    requireOpaqueRef(responseId, 'Claude interaction response');
  }
}

function requireNativeId(value: string, label: string): void {
  const normalized = value.trim();
  if (!normalized || normalized.length > 512 || hasControlCharacter(normalized)) {
    throw new Error(`${label} is invalid.`);
  }
}

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) <= 31) {
      return true;
    }
  }
  return false;
}

function requireOpaqueRef(value: string, label: string): void {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(value)) {
    throw new Error(`${label} is invalid.`);
  }
}

function requirePositive(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${label} must be positive.`);
  }
}

function copyDynamicConfig(config: ClaudeDynamicExecutionConfig): ClaudeDynamicExecutionConfig {
  return {
    ...(config.model !== undefined ? { model: config.model } : {}),
    ...(config.permissionMode !== undefined ? { permissionMode: config.permissionMode } : {}),
    ...(config.effortLevel !== undefined ? { effortLevel: config.effortLevel } : {}),
    ...(config.mcpServers !== undefined ? { mcpServers: { ...config.mcpServers } } : {}),
  };
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function trimOldestMapEntries<K, V>(map: Map<K, V>, maximum: number): void {
  while (map.size > maximum) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) {
      return;
    }
    map.delete(oldest);
  }
}

function trimOldestSetEntries<T>(set: Set<T>, maximum: number): void {
  while (set.size > maximum) {
    const oldest = set.values().next().value;
    if (oldest === undefined) {
      return;
    }
    set.delete(oldest);
  }
}

function createTerminalNotification(): Pick<
NativeTaskOwner,
'terminalNotification' | 'resolveTerminalNotification'
> {
  let resolveTerminalNotification!: (status: 'completed' | 'failed' | 'stopped') => void;
  const terminalNotification = new Promise<'completed' | 'failed' | 'stopped'>(resolve => {
    resolveTerminalNotification = resolve;
  });
  return { terminalNotification, resolveTerminalNotification };
}

function withTimeout<T>(
  operation: Promise<T>,
  scheduler: ClaudeExecutionScheduler,
  timeoutMs: number,
): Promise<T | undefined> {
  return new Promise(resolve => {
    let settled = false;
    const finish = (value: T | undefined) => {
      if (settled) {
        return;
      }
      settled = true;
      scheduler.clearTimeout(timeout);
      resolve(value);
    };
    const timeout = scheduler.setTimeout(() => finish(undefined), timeoutMs);
    void operation.then(value => finish(value), () => finish(undefined));
  });
}

function withAbortableTimeout<T>(
  operation: Promise<T>,
  abort: AbortController,
  scheduler: ClaudeExecutionScheduler,
  timeoutMs: number,
): Promise<T | undefined> {
  return new Promise(resolve => {
    let settled = false;
    const finish = (value: T | undefined) => {
      if (settled) {
        return;
      }
      settled = true;
      scheduler.clearTimeout(timeout);
      resolve(value);
    };
    const timeout = scheduler.setTimeout(() => {
      abort.abort();
      finish(undefined);
    }, timeoutMs);
    void operation.then(value => finish(value), () => finish(undefined));
  });
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error';
}
