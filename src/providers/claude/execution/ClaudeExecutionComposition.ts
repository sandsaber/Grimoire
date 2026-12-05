import { randomUUID } from 'node:crypto';

import { type Options,query as agentQuery } from '@anthropic-ai/claude-agent-sdk';

import { delayThroughWindow } from '@/app/execution/hostTimers';
import { ProviderWorkspaceHolder } from '@/app/execution/ProviderWorkspaceHolder';
import type { ProviderAuxiliarySource } from '@/core/auxiliary/ProviderAuxiliarySource';
import { resolveConfiguredTitleModel } from '@/core/auxiliary/titleModel';
import {
  executionSessionId,
  interactionId,
  runId,
  sessionInstanceId,
} from '@/core/execution/ExecutionIds';
import type {
  BackendLifecycleRegistration,
  ExecutionLifecycleRegistry,
} from '@/core/execution/ExecutionLifecycleRegistry';
import type { ProviderWorkspaceSlots } from '@/core/providers/ProviderModule';
import type { ProviderRuntimePorts } from '@/core/providers/ProviderModule';
import { ProviderSettingsCoordinator } from '@/core/providers/ProviderSettingsCoordinator';
import {
  type BoundConversation,
  ExecutionChatRuntimeAdapter,
  type ExecutionChatRuntimeHostPorts,
} from '@/core/runtime/execution/ExecutionChatRuntimeAdapter';
import type { ChatTurnRequest, PreparedChatTurn } from '@/core/runtime/types';
import type { PermissionMode } from '@/core/types/settings';
import { resolveRunAbsoluteTimeoutMs } from '@/core/types/settings';
import type GrimoirePlugin from '@/main';
import { createClaudeModuleContext } from '@/providers/claude/app/ClaudeModuleContext';
import { claudePlanUsageStore } from '@/providers/claude/app/ClaudePlanUsageStore';
import { getClaudeWorkspaceServices } from '@/providers/claude/app/ClaudeWorkspaceServices';
import { ClaudeAuxQueryRunner } from '@/providers/claude/auxiliary/ClaudeAuxQueryRunner';
import { claudeProviderModule } from '@/providers/claude/ClaudeProviderModule';
import { ClaudeAuxiliaryQuery } from '@/providers/claude/execution/ClaudeAuxiliaryQuery';
import { ClaudeContentPresenter } from '@/providers/claude/execution/ClaudeContentPresenter';
import type { ClaudeSessionIntent } from '@/providers/claude/execution/ClaudeExecutionBackend';
import {
  ClaudeExecutionBackend,
  type ClaudeExecutionBackendContext,
  type ClaudeExecutionQueryFactory,
} from '@/providers/claude/execution/ClaudeExecutionBackend';
import {
  ClaudeExecutionRequests,
  type ClaudeInvocationEnvironment,
} from '@/providers/claude/execution/ClaudeExecutionRequests';
import { ClaudeInteractionBridge } from '@/providers/claude/execution/ClaudeInteractionBridge';
import { ClaudeInteractionPresenter } from '@/providers/claude/execution/ClaudeInteractionPresenter';
import { ClaudeProjectionResultSink } from '@/providers/claude/execution/ClaudeProjectionResultSink';
import {
  ClaudeSdkExecutionQueryFactory,
  type ClaudeSdkQueryFunction,
} from '@/providers/claude/execution/ClaudeSdkExecutionAdapter';
import { ClaudeTaskOutputLoader } from '@/providers/claude/execution/ClaudeTaskOutputLoader';
import { readClaudeTurnAnswer } from '@/providers/claude/execution/ClaudeTranscriptRecovery';
import { createStopSubagentHook } from '@/providers/claude/hooks/SubagentHooks';
import { encodeClaudeTurn } from '@/providers/claude/prompt/ClaudeTurnEncoder';
import { QueryOptionsBuilder } from '@/providers/claude/runtime/ClaudeQueryOptionsBuilder';
import { createClaudeRewindBackup } from '@/providers/claude/runtime/ClaudeRewindService';
import { getClaudeState } from '@/providers/claude/types/providerState';
import { claudeChatUIConfig } from '@/providers/claude/ui/ClaudeChatUIConfig';
import { getEnhancedPath,parseEnvironmentVariables } from '@/utils/env';
import { getVaultPath } from '@/utils/path';

import { isRecord } from '../../../utils/records';

/** What an auxiliary answer may be, before it is refused as too large. */
const AUXILIARY_RESULT_BYTE_LIMIT = 64_000;

/**
 * Claude chat execution, assembled from the running plugin.
 *
 * One object per plugin load, holding what the backend and every tab runtime
 * must agree on: the store behind the kernel's request references and the SDK
 * options behind its startup references, and the bridge that turns a permission
 * request into something a tab can show. None of these can be handed out as
 * copies — a reference minted against one store resolves to nothing in another.
 *
 * It lives in `src/app/` because the backend takes no plugin and no vault: it
 * is a strict module by the composition gate, and everything ambient reaches it
 * as a port constructed here.
 *
 * Still legacy beside it, until their own checkpoints: Claude's **workspace**
 * services — commands, agents, MCP, models, the settings tab — are registered
 * the old way, and its **auxiliary** services (titles, refinement, inline
 * edits) run on their own cold-start queries. Those are M5's, and a session or
 * process conflict between them and this path is a stop condition.
 */
export class ClaudeExecution {
  private readonly requests = new ClaudeExecutionRequests(
    () => opaqueId('claudereq'),
    () => this.environment(),
  );

  /**
   * One bridge per plugin load, and it holds what the kernel must not.
   *
   * A control record carries an opaque reference to a presentation; the
   * presentation itself — the command, the questions, the plan — stays here,
   * and the surface reads it back by that reference. Shared across tabs for the
   * same reason the request store is: a reference minted against one is
   * unresolvable in another.
   */
  private readonly presenters = new Set<ClaudeInteractionPresenter>();
  /** Per execution session: the tab to tell when its session stops resuming. */
  private readonly unusableSessionListeners = new Map<string, () => void>();
  private readonly disposers: Array<() => void> = [];
  private backend: ClaudeExecutionBackend | undefined;

  private readonly interactions = new ClaudeInteractionBridge({
    // The mode *this* provider was given, not `settings.permissionMode`, which
    // is the projection of whichever provider the settings tab is showing —
    // the defect wave 1 found in a real vault, where Antigravity refused every
    // turn while its own toggle read Auto-approve.
    permissionMode: () => ProviderSettingsCoordinator
      .getProviderSettingsSnapshot(this.plugin.settings, 'claude')
      .permissionMode,
    resolveSdkPermissionMode: (mode: PermissionMode) => (
      QueryOptionsBuilder.resolveClaudeSdkPermissionMode(mode)
    ),
  });

  /**
   * This provider's workspace slots, built on the first question.
   *
   * The context is built with no conversation and with every runtime port
   * refusing: a workspace slot answers about the plugin, never about a tab, and
   * one that reached for a tab's session would be answering from whichever tab
   * happened to build the workspace first. Refusing says so where it happens.
   */
  private readonly workspaceHolder = new ProviderWorkspaceHolder(
    claudeProviderModule.workspace,
    () => createClaudeModuleContext(this.plugin, () => null,
      {
      executionSessionId: () => runtimeOnly('executionSessionId'),
      rewind: () => runtimeOnly('rewind'),
    }),
  );

  constructor(
    private readonly plugin: GrimoirePlugin,
    private readonly registry: ExecutionLifecycleRegistry,
  ) {}

  /** The store every tab runtime will reference its turns through. */
  get turnRequests(): ClaudeExecutionRequests {
    return this.requests;
  }

  /** The registry this composition's backend is registered with. */
  get lifecycleRegistry(): ExecutionLifecycleRegistry {
    return this.registry;
  }

  /**
   * The backend, over the official SDK by default.
   *
   * The SDK's own `query` is a parameter because it is the seam between
   * provider protocol and the process: a test that has to start `claude` to
   * check how a turn is composed is testing the wrong thing. Everything above
   * it — the startup reference, the options built from live settings, the store
   * the request came from — is the real path.
   */

  /**
   * Claude's auxiliary services, behind the seam all nine now share.
   *
   * The runner is still a cold SDK query rather than a kernel run: this
   * composition's auxiliary reference space is the one thing it refuses rather
   * than answers, and wiring it is a step of its own — behind this seam, which
   * is why the seam went uniform first.
   */
  auxiliarySource(): ProviderAuxiliarySource {
    return {
      createRunner: purpose => new ClaudeAuxQueryRunner(this.plugin, purpose),
      resolveTitleModel: () => this.resolveTitleModel(),
    };
  }

  /**
   * Claude answers with a model even when it does not own the configured one.
   *
   * The other five return nothing and let the provider pick — Claude names a
   * cheap model instead, because a title is one short answer and the
   * conversation model may be the expensive one. Preserved exactly, including
   * the environment override that lets a user redirect it.
   */
  private resolveTitleModel(): string {
    const settings = this.plugin.settings as unknown as Record<string, unknown>;
    const owned = resolveConfiguredTitleModel(
      settings,
      (modelId, scoped) => claudeChatUIConfig.ownsModel(modelId, scoped),
    );
    if (owned) {
      return owned;
    }
    const envVars = parseEnvironmentVariables(
      this.plugin.getActiveEnvironmentVariables('claude'),
    );
    return envVars.ANTHROPIC_DEFAULT_HAIKU_MODEL || 'claude-haiku-4-5';
  }

  createBackend(
    queryFunction: ClaudeSdkQueryFunction = agentQuery,
  ): ClaudeExecutionBackend {
    const queryFactory: ClaudeExecutionQueryFactory = this.createQueryFactory(queryFunction);
    const context: ClaudeExecutionBackendContext = {
      // Wired, because the guarantee is written down: a dialog left unanswered
      // on purpose has to leave a record, or it reads as a stall to whoever
      // finds the turn stopped. Optional on the context and therefore easy to
      // declare and never supply, which is what it was.
      recordDebugLog: entry => this.plugin.recordDebugLog(entry),
      queryFactory,
      requestResolver: this.requests,
      interactionBridge: this.interactions,
      resultSink: new ClaudeProjectionResultSink(),
      taskResultLoader: new ClaudeTaskOutputLoader(),
      reconciler: {
        reconcile: async ({ nativeSessionRef, userMessageId, singleInput }) => {
          const vault = getVaultPath(this.plugin.app);
          if (vault && singleInput) {
            const dir = getClaudeWorkspaceServices(this.plugin).getClaudeConfigDir();
            const answer = await readClaudeTurnAnswer(vault, dir, nativeSessionRef, userMessageId);
            if (answer) return { kind: 'answer', answer };
          }
          return { kind: 'unknown', effectsPossible: true };
        },
      },
      auxiliaryQueries: new ClaudeAuxiliaryQuery(
        {
          // Auxiliary work — titles, refinement, inline edits — still runs on
          // the legacy services until M5, and this composition has no reference
          // space of its own for it yet. Refused rather than answered emptily:
          // an auxiliary turn that silently returns nothing is the failure mode
          // this migration exists to remove.
          resolve: async () => {
            throw new Error('Claude auxiliary execution is not wired to the kernel yet.');
          },
        },
        AUXILIARY_RESULT_BYTE_LIMIT,
        agentQuery,
        this.scheduler(),
      ),
      scheduler: this.scheduler(),
      sessionInstanceIdFactory: () => sessionInstanceId(opaqueId('si')),
      interactionIdFactory: () => interactionId(opaqueId('ix')),
      // The safety net the legacy runtime wrapped its rewind in: a copy of what
      // the preview says is about to change, restored if the apply fails. The
      // backend cannot take one itself — it has no vault — so it reaches the
      // same helper through here.
      // Routed by execution session because the backend is one object for every
      // tab: the session that was refused is the one whose conversation has to
      // let its binding go.
      onSessionUnusable: id => this.unusableSessionListeners.get(id)?.(),
      reportConnectionLost: error => {
        this.plugin.recordDebugLog({
          error,
          event: 'execution.connection.lost',
          level: 'warn',
          scope: 'claude',
        });
      },
      runAbsoluteTimeoutMs: () => resolveRunAbsoluteTimeoutMs(this.plugin.settings),
      rewindBackup: {
        create: filesChanged => createClaudeRewindBackup(
          filesChanged ? [...filesChanged] : undefined,
          getVaultPath(this.plugin.app),
        ),
      },
    };
    this.backend = new ClaudeExecutionBackend(context);
    return this.backend;
  }

  /**
   * The backend as the kernel registers it, with its two side ports.
   *
   * `interactions` is not optional dressing: the registry refuses to resolve an
   * interaction for a backend that declared no resolution port, so a
   * registration without it opens approvals nobody can answer — the SDK waits
   * on a permission for ever and the turn never ends. Found exactly that way,
   * by a turn that hung on its first tool.
   */
  createBackendRegistration(queryFunction?: ClaudeSdkQueryFunction): BackendLifecycleRegistration {
    const backend = queryFunction ? this.createBackend(queryFunction) : this.createBackend();
    return { backend, interactions: backend, recovery: backend };
  }


  /**
   * The Claude chat runtime, over the kernel.
   *
   * One per tab, not one per provider. Two
   * things are built per tab rather than shared: the content presenter, because
   * it tracks a turn's streamed text and the session the tab is on, and the
   * interaction presenter, because a prompt belongs to the tab that raised it.
   */

  /** This provider's workspace slots, built on the first question. */
  workspace(): Promise<ProviderWorkspaceSlots> {
    return this.workspaceHolder.resolve();
  }

  /**
   * The workspace if it has already been built, and nothing if it has not.
   *
   * For the callers that cannot wait: a plan indicator reads what it holds
   * while a tab paints, and a promise on that path is a paint that waits.
   */
  builtWorkspace(): ProviderWorkspaceSlots | null {
    return this.workspaceHolder.peek() ?? null;
  }

  createRuntime(): ExecutionChatRuntimeAdapter {
    let conversation: BoundConversation | null = null;
    let adapter: ClaudeRuntimeAdapter | undefined;
    let currentExecutionSession: string | null = null;
    const boundConversation = (): BoundConversation | null => conversation;
    const scope = opaqueId('claudetab');
    const content = new ClaudeContentPresenter({
      settings: () => {
        const settings = ProviderSettingsCoordinator.getProviderSettingsSnapshot(
          this.plugin.settings,
          'claude',
        );
        const model = typeof settings.model === 'string' ? settings.model : undefined;
        return {
          ...(model ? { intendedModel: model } : {}),
          ...(isRecord(settings.customContextLimits)
            ? { customContextLimits: settings.customContextLimits }
            : {}),
        };
      },
      // What the turn cost, and what the plan has left. Both are in the SDK's
      // own messages and in nothing else the surface reads, so a path that
      // renders chunks and drops the message leaves the indicator empty.
      onUsageMessage: message => {
        if (claudePlanUsageStore.recordSdkMessage(message)) {
          this.refreshSelectors();
        }
      },
      // The SDK approves `EnterPlanMode` itself, so this tool call in the
      // stream is the only sign the turn began planning.
      onPlanModeEntered: () => {
        const sync = adapter?.interactionCallbacks().permissionModeSync;
        if (typeof sync === 'function') {
          (sync as (mode: string) => void)('plan');
        }
      },
    });
    // Read late: the surface installs its callbacks on the runtime after this
    // constructs, so a presenter that captured them now would capture nothing.
    const presenter = new ClaudeInteractionPresenter(
      this.interactions,
      () => adapter?.interactionCallbacks() ?? {},
    );
    this.presenters.add(presenter);
    // Released by the tab that owns it, and again at plugin dispose for a tab
    // that never closed. Only the second existed: a vault opened and closed all
    // day accumulated one subscription per tab, each holding a presenter for a
    // view that is gone. Grok and OpenCode release theirs at tab close.
    const unsubscribeSettled = this.interactions.onSettled(ref => presenter.dismiss(ref));
    let settledReleased = false;
    const releaseSettled = (): void => {
      if (settledReleased) {
        return;
      }
      settledReleased = true;
      unsubscribeSettled();
    };
    this.disposers.push(releaseSettled);

    const ports: ExecutionChatRuntimeHostPorts = {
      prepareTurn: (request: ChatTurnRequest) => encodeClaudeTurn(
        request,
        getClaudeWorkspaceServices(this.plugin).mcpManager,
      ),
      encodeRequestRef: (turn: PreparedChatTurn) => {
        // The turn boundary, and the one place a turn is known to be starting.
        // Without it `sawStreamText` and `sawStreamThinking` stayed true for the
        // life of a conversation, so a later turn whose assistant message
        // arrives with no deltas of its own rendered nothing — the presenter's
        // "a turn that streamed nothing still renders" path never ran again
        // after the first turn that did stream. Grok and OpenCode do this here.
        content.beginTurn();
        return this.requests.reference({
        prompt: turn.prompt,
        ...(turn.request.images?.length ? { images: [...turn.request.images] } : {}),
        // Read at dispatch, not now: a turn queued before another one finishes
        // must resume the session that one created rather than the one this tab
        // was on when the user pressed send.
        session: () => claudeSessionIntent(boundConversation(), content.lastSessionId()),
        // Whether *this tab* has a subagent running, asked when the SDK wants
        // to stop. Read late for the same reason as the session: the surface
        // installs its provider after this runtime is built.
        subagentState: () => {
          const provider = adapter?.interactionCallbacks().subagentState;
          return typeof provider === 'function'
            ? (provider as () => { hasRunning: boolean } | Promise<{ hasRunning: boolean }>)()
            : { hasRunning: false };
        },
        });
      },
      // Steering carries the input and nothing else: the turn it joins was
      // launched with the parameters, and it is not being started again. No
      // `beginTurn` — that marks the one place a turn is known to be starting,
      // and a steer joins one already under way.
      encodeSteerRef: (turn: PreparedChatTurn) => this.requests.reference({
        prompt: turn.prompt,
        ...(turn.request.images?.length ? { images: [...turn.request.images] } : {}),
        session: () => claudeSessionIntent(boundConversation(), content.lastSessionId()),
      }),
      // The session this conversation is on, which the kernel records and a
      // resume asks for. The presenter's copy comes first because a new
      // conversation learns its session mid-turn, and the record is written
      // only after that turn ends.
      currentSessionId: () => {
        const bound = boundConversation();
        const state = getClaudeState(bound?.providerState);
        return state.providerSessionId ?? bound?.sessionId ?? content.lastSessionId() ?? null;
      },
      syncConversation: next => {
        if (next?.id !== conversation?.id) {
          // A different conversation — or none — is a different session, and
          // the presenter's is only this one's while this one is bound to it.
          content.forgetConversation();
        }
        conversation = next;
      },
      presentProviderContent: payload => content.present(payload),
      // The presenter retains SDK failures and safe dispatch diagnostics so
      // the terminal renders one actionable error instead of a generic refusal.
      describeFailure: reason => (
        reason === 'provider-failure' || reason === 'pre-dispatch-rejected' || reason === 'dispatch-unknown'
          ? content.lastFailure() : undefined
      ),
      consumeProviderTurnMetadata: () => content.consumeTurnMetadata(),
      interactionPresenter: presenter,
      delay: delayThroughWindow,
      reportCleanupFailure: error => {
        this.plugin.recordDebugLog({
          error,
          event: 'execution.cleanup.failed',
          level: 'warn',
          scope: 'claude',
        });
      },
    };

    // Built here, not passed in: the module's history contribution answers
    // about *this tab's* conversation, so the context has to close over the
    // same one the ports above sync.
    const contributions = claudeProviderModule.runtimePorts(createClaudeModuleContext(
      this.plugin,
      boundConversation,
      {
        executionSessionId: () => currentExecutionSession,
        // The backend owns the SDK query a rewind restores files through, so
        // the module's slot reaches it rather than reimplementing the walk.
        rewind: async input => (
          this.backend?.rewind(input)
          ?? { canRewind: false, error: 'Claude execution is not running.' }
        ),
      },
    ));

    const runtime = new ClaudeRuntimeAdapter(
      {
        registry: this.registry,
        backendId: claudeProviderModule.execution.descriptor.backendId,
        capabilities: claudeProviderModule.capabilities,
        // The conversation the tab is showing, read when a session is
        // established: this is what a deleted conversation's control records
        // are found by (D4). The tab's own id stands in only while no
        // conversation is bound, which is a session that belongs to no chat.
        owner: () => (conversation?.id
          ? { kind: 'conversation', ownerId: conversation.id }
          // A tab with no conversation yet owns this session itself, and
          // saying `conversation` about it is what made its records
          // unreachable: deleting a chat looks for its own id and never finds
          // one keyed by a tab. Named for what it is, so the startup sweep can
          // remove what a closed tab left behind.
          : { kind: 'internal-service', ownerId: scope }),
        // Captured on the way out: a rewind runs against the session this tab
        // is executing in, and the id is minted here rather than reported back.
        nextExecutionSessionId: () => {
          if (currentExecutionSession) {
            this.unusableSessionListeners.delete(currentExecutionSession);
          }
          currentExecutionSession = opaqueId('es');
          this.unusableSessionListeners.set(
            currentExecutionSession,
            () => adapter?.noteSessionUnusable(),
          );
          return executionSessionId(currentExecutionSession);
        },
        nextRunId: () => runId(opaqueId('run')),
      },
      ports,
      contributions,
      () => {
        // The tab closing is when the prompts it raised stop being anyone's.
        presenter.dismissAll();
        releaseSettled();
        this.presenters.delete(presenter);
        if (currentExecutionSession) {
          this.unusableSessionListeners.delete(currentExecutionSession);
        }
      },
    );
    adapter = runtime;
    return runtime;
  }

  /** Redraws the model and plan indicators of every open view. */
  private refreshSelectors(): void {
    for (const view of this.plugin.getAllViews()) {
      view.refreshModelSelector();
    }
  }

  /** Drops every reference held, and takes down whatever is on screen. */
  dispose(): void {
    // The half the contract makes mandatory: a workspace built lazily is still
    // a workspace, and an unload that never released it leaves whatever it
    // opened behind the plugin that opened it.
    void this.workspaceHolder.dispose().catch(() => undefined);

    // Taken down before the subscriptions are dropped: unsubscribing first
    // empties the set this iterates, and the prompts stay on screen.
    for (const presenter of this.presenters) {
      presenter.dismissAll();
    }
    for (const disposer of this.disposers.splice(0)) {
      disposer();
    }
    this.presenters.clear();
    this.requests.dispose();
  }

  private createQueryFactory(queryFunction: ClaudeSdkQueryFunction): ClaudeExecutionQueryFactory {
    return new ClaudeSdkExecutionQueryFactory({
      resolve: (startupRef: string, signal: AbortSignal): Promise<Options> => (
        this.requests.resolveStartupOptions(startupRef, signal)
      ),
    }, queryFunction);
  }

  private scheduler() {
    return {
      setTimeout: (callback: () => void, delayMs: number) => window.setTimeout(callback, delayMs),
      clearTimeout: (handle: unknown) => window.clearTimeout(
        handle as ReturnType<typeof setTimeout>,
      ),
    };
  }

  /**
   * Everything a queued turn is started against, read now rather than when it
   * was queued.
   *
   * The same rule the other two compositions follow: a turn queued before a
   * settings change must start the SDK the user has configured now.
   */
  private async environment(): Promise<ClaudeInvocationEnvironment> {
    const workspace = getClaudeWorkspaceServices(this.plugin);
    const cliPath = this.plugin.getResolvedProviderCliPath('claude');
    if (!cliPath) {
      throw new Error('The Claude CLI could not be resolved.');
    }
    const vaultPath = getVaultPath(this.plugin.app);
    if (!vaultPath) {
      throw new Error('Claude execution requires a vault path.');
    }
    const settings = ProviderSettingsCoordinator.getProviderSettingsSnapshot(
      this.plugin.settings,
      'claude',
    );
    const customEnv = parseEnvironmentVariables(
      this.plugin.getActiveEnvironmentVariables('claude'),
    );
    return {
      context: {
        vaultPath,
        cliPath,
        settings,
        customEnv,
        enhancedPath: getEnhancedPath(customEnv.PATH, cliPath),
        mcpManager: workspace.mcpManager,
        pluginManager: workspace.pluginManager,
      },
      // The fallback for a turn that carries no answer of its own: every turn
      // a tab sends does, and it is the tab that knows whether a subagent is
      // running. A turn without one blocks nothing.
      hooks: { Stop: [createStopSubagentHook(() => ({ hasRunning: false }))] },
    };
  }
}

function opaqueId(prefix: string): string {
  return `${prefix}-${randomUUID().replaceAll('-', '')}`;
}

/**
 * The adapter, typed for this provider's settings and told when its tab closes.
 *
 * The tab closing is the only lifecycle the adapter has no port for, and it is
 * when a prompt this tab raised stops being anyone's: leaving it open locks the
 * composer of a view that no longer exists.
 */
class ClaudeRuntimeAdapter extends ExecutionChatRuntimeAdapter {
  constructor(
    context: ConstructorParameters<typeof ExecutionChatRuntimeAdapter>[0],
    ports: ConstructorParameters<typeof ExecutionChatRuntimeAdapter>[1],
    features: ProviderRuntimePorts,
    private readonly releaseTab: () => void,
  ) {
    super(context, ports, features);
  }

  override async cleanup(): Promise<void> {
    try {
      await super.cleanup();
    } finally {
      this.releaseTab();
    }
  }
}

/**
 * Where this tab's next turn continues from.
 *
 * A fork before its first turn has a source and no session of its own; a
 * conversation with a session resumes it; anything else is new. The presenter's
 * session is the last fallback and it matters: a new conversation learns its
 * session mid-turn, and the record that would carry it is written only after
 * that turn ends — so without it every second turn would start again.
 */
function claudeSessionIntent(
  bound: BoundConversation | null,
  observedSessionId: string | undefined,
): ClaudeSessionIntent {
  const state = getClaudeState(bound?.providerState);
  if (state.forkSource && !state.providerSessionId && !bound?.sessionId) {
    return {
      kind: 'fork',
      sourceSessionId: state.forkSource.sessionId,
      resumeAt: state.forkSource.resumeAt,
    };
  }
  const sessionId = state.providerSessionId ?? bound?.sessionId ?? observedSessionId;
  return sessionId ? { kind: 'resume', sessionId } : { kind: 'new' };
}


/**
 * A runtime port reached from a workspace context.
 *
 * Refused rather than answered: these are a tab's, and a workspace slot that
 * asked for one would be answering from whichever tab happened to build the
 * workspace first. Nothing does today, and this is what would happen if
 * something started.
 */
function runtimeOnly(port: string): never {
  throw new Error(`Runtime port "${port}" is not available from a workspace context.`);
}
