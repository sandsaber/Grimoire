import {
  type CanUseTool,
  type Options,
  type Query,
  query as agentQuery,
  type SDKMessage,
} from '@anthropic-ai/claude-agent-sdk';

import type { Unsubscribe } from '@/core/execution/ExecutionContracts';

import { CLAUDE_ASK_USER_QUESTION_DIALOG_KIND } from '../runtime/claudeAskUserQuestion';
import type {
  ClaudeExecutionInterruptOptions,
  ClaudeExecutionQuery,
  ClaudeExecutionQueryFactory,
  ClaudeExecutionQueryFactoryInput,
} from './ClaudeExecutionBackend';

export interface ClaudeSdkStartupOptionsResolver {
  resolve(startupRef: string, signal: AbortSignal): Promise<Options>;
}

export type ClaudeSdkQueryFunction = typeof agentQuery;

/**
 * Provider-owned bridge to the official SDK. Startup options remain outside the
 * durable control plane and every created wrapper owns exactly one SDK query.
 */
export class ClaudeSdkExecutionQueryFactory implements ClaudeExecutionQueryFactory {
  constructor(
    private readonly optionsResolver: ClaudeSdkStartupOptionsResolver,
    private readonly queryFunction: ClaudeSdkQueryFunction = agentQuery,
  ) {}

  async create(input: ClaudeExecutionQueryFactoryInput): Promise<ClaudeExecutionQuery> {
    const resolved = await this.optionsResolver.resolve(input.startupRef, input.signal);
    throwIfAborted(input.signal);
    const canUseTool: CanUseTool = (toolName, toolInput, options) => input.canUseTool(
      toolName,
      toolInput,
      {
        signal: options.signal,
        requestId: options.requestId,
        toolUseId: options.toolUseID,
        ...(options.decisionReason ? { decisionReason: options.decisionReason } : {}),
        ...(options.blockedPath ? { blockedPath: options.blockedPath } : {}),
        ...(options.agentID ? { agentID: options.agentID } : {}),
        ...(options.suggestions ? { suggestions: options.suggestions } : {}),
        ...(options.title ? { title: options.title } : {}),
        ...(options.displayName ? { displayName: options.displayName } : {}),
        ...(options.description ? { description: options.description } : {}),
      },
    );
    const options: Options = {
      ...resolved,
      canUseTool,
      // Declared together, because the CLI treats an absent
      // `supportedDialogKinds` as "this host cannot draw dialogs" and fails
      // closed: a question then degrades to its no-dialog behaviour instead of
      // reaching the handler below. Set here beside `canUseTool` for the same
      // reason that one is — both are answers this query owns, and the startup
      // options are resolved before there is a query to own them.
      // The tool call's own id, forwarded so the backend can recognise a dialog
      // it has already opened: the CLI re-delivers one under a fresh control
      // request id after a reconnect, and without this every delivery looks new
      // and draws a second question card for one tool call. Spelled `toolUseID`
      // by the SDK, which is how an earlier reading of this concluded the field
      // did not exist.
      //
      // **The cast is load-bearing and says so.** `UserDialogResult` is
      // `{behavior:'completed', result}` or `{behavior:'cancelled'}` and names
      // no `null`, while the protocol's own rule for a dialog kind this host
      // never declared is to leave the request *unanswered* — `cancelled` is a
      // settlement, and on a multi-client session it closes the other client's
      // dialog as if the user had dismissed it. `null` is how that is spelled:
      // it skips the transport write. Shipped the same way on `main`; the type
      // is narrower than the contract, so the widening happens here, once,
      // rather than being spread through the handler.
      onUserDialog: (request, dialogOptions) => input.onUserDialog(
        {
          dialogKind: request.dialogKind,
          payload: request.payload,
          ...(request.toolUseID ? { toolUseId: request.toolUseID } : {}),
        },
        { signal: dialogOptions.signal },
      ) as ReturnType<NonNullable<Options['onUserDialog']>>,
      supportedDialogKinds: [CLAUDE_ASK_USER_QUESTION_DIALOG_KIND],
      ...(input.nativeSessionRef ? { resume: input.nativeSessionRef } : {}),
      ...(input.resumeAt ? { resumeSessionAt: input.resumeAt } : {}),
      ...(input.forkSession ? { forkSession: true } : {}),
    };
    const query = this.queryFunction({
      prompt: input.messages,
      options,
    });
    if (input.signal.aborted) {
      query.close();
      throwIfAborted(input.signal);
    }
    return new ClaudeSdkExecutionQuery(query);
  }
}

function throwIfAborted(signal: AbortSignal): void {
  if (!signal.aborted) {
    return;
  }
  throw signal.reason instanceof Error ? signal.reason : new Error('Operation aborted.');
}

class ClaudeSdkExecutionQuery implements ClaudeExecutionQuery {
  private readonly connectionLossListeners = new Set<(error?: Error) => void>();
  private readonly stdin: NodeJS.WritableStream | undefined;
  private closed = false;

  constructor(private readonly query: Query) {
    this.stdin = readProcessStdin(query);
    this.stdin?.on('error', this.handleStdinError);
    this.stdin?.once('close', this.handleStdinClose);
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKMessage> {
    return this.query[Symbol.asyncIterator]();
  }

  interrupt(options?: ClaudeExecutionInterruptOptions): Promise<unknown> {
    if (!options) return this.query.interrupt();
    // SDK 0.3.310 accepts cancelQueued and emits cancel_queued on the wire,
    // but its Query declaration still omits that parameter. Keep the widening
    // at this boundary; the backend requires the CLI's advertised capability
    // and validates the receipt before confirming cancellation.
    const query = this.query as Query & {
      interrupt(options: ClaudeExecutionInterruptOptions): ReturnType<Query['interrupt']>;
    };
    return query.interrupt(options);
  }

  async setPermissionMode(mode: Parameters<Query['setPermissionMode']>[0]): Promise<void> {
    const receipt = await this.query.setPermissionMode(mode);
    // The backend caches the requested mode on success. Older hosts omit the receipt.
    if (receipt?.mode !== undefined && receipt.mode !== mode) {
      throw new Error(`Claude applied permission mode "${receipt.mode}" instead of "${mode}".`);
    }
  }

  setModel(model?: string): Promise<void> {
    return this.query.setModel(model);
  }

  applyFlagSettings(settings: Parameters<Query['applyFlagSettings']>[0]): Promise<void> {
    return this.query.applyFlagSettings(settings);
  }

  setMcpServers(servers: Parameters<Query['setMcpServers']>[0]): Promise<unknown> {
    return this.query.setMcpServers(servers);
  }

  rewindFiles(
    userMessageId: string,
    options?: { readonly dryRun?: boolean },
  ): ReturnType<Query['rewindFiles']> {
    return this.query.rewindFiles(userMessageId, options);
  }

  stopTask(taskId: string): Promise<void> {
    return this.query.stopTask(taskId);
  }

  onConnectionLost(listener: (error?: Error) => void): Unsubscribe {
    this.connectionLossListeners.add(listener);
    return () => this.connectionLossListeners.delete(listener);
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.detachStdinListeners();
    this.connectionLossListeners.clear();
    this.query.close();
  }

  private readonly handleStdinError = (error: Error): void => {
    if (this.closed) {
      return;
    }
    for (const listener of this.connectionLossListeners) {
      listener(error);
    }
  };

  private readonly handleStdinClose = (): void => {
    this.detachStdinListeners();
  };

  private detachStdinListeners(): void {
    this.stdin?.removeListener('error', this.handleStdinError);
    this.stdin?.removeListener('close', this.handleStdinClose);
  }
}

function readProcessStdin(query: Query): NodeJS.WritableStream | undefined {
  const transport = (query as unknown as {
    readonly transport?: { readonly processStdin?: NodeJS.WritableStream };
  }).transport;
  const stdin = transport?.processStdin;
  return stdin && typeof stdin.on === 'function' && typeof stdin.removeListener === 'function'
    ? stdin
    : undefined;
}
