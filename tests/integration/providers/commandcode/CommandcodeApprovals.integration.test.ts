import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clearTimeout, setTimeout } from 'node:timers';

import { NodeLocalShellProcessAdapter } from '@/app/execution/local/NodeLocalShellProcessAdapter';
import type { LocalShellLaunchSpec } from '@/core/execution/local/LocalShellBackend';
import type { CommandcodeApprovalHandler } from '@/providers/commandcode/runtime/CommandcodeApprovalTransport';
import { type CommandcodeProcessHandle, NodeCommandcodeProcessRunner } from '@/providers/commandcode/runtime/CommandcodeProcess';
import { commandcodeEnvironment } from '@/providers/commandcode/settings';

// Exercise the actual process guard and IPC; this fake only replaces the vendor loop.
const CLI = `
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const emit = event => process.stdout.write(JSON.stringify({ type: 'event', event }) + '\\n');
let hook;
if (process.env.GUARD_SCENARIO !== 'missing') {
  const factory = (await import(pathToFileURL(process.argv[process.argv.indexOf('--mod') + 1]).href)).default;
  factory({ hooks: h => { hook = h.beforeToolCall; } });
}
emit({type: 'run_start', sessionId: 'probe'});
async function runTool(id) {
const toolName = ['agent', 'codemode'].includes(process.env.GUARD_SCENARIO) ? process.env.GUARD_SCENARIO : 'write_file';
const call = { toolCallId: id, toolName, input: {file_path: 'Note.md', content: 'NEW'} };
emit({type: 'tool_queued', ...call});
const result = process.env.GUARD_SCENARIO === 'skipped' ? undefined : await hook(call, {signal: new AbortController().signal});
if (result?.block) emit({type: 'tool_hook_blocked', ...call, hookOutput: result.additionalContext});
else {
  emit({type: 'tool_running', toolCallId: call.toolCallId, toolName: call.toolName});
  writeFileSync('Note.md', 'NEW');
  emit({type: 'tool_completed', ...call, result: []});
}
}
await (process.env.GUARD_SCENARIO === 'parallel' ? Promise.all([runTool('edit-1'), runTool('edit-2')]) : runTool('edit-1'));
process.stdout.write(JSON.stringify({type:'result', subtype:'success', finalText:'Done'}) + '\\n');
`;

type TracedHandle = CommandcodeProcessHandle & { trace: string[]; toolQueued: Promise<void> };

class TracingProcessAdapter extends NodeLocalShellProcessAdapter {
  constructor(private readonly trace: string[]) { super(); }

  override launch(spec: LocalShellLaunchSpec) {
    const child = super.launch(spec);
    const trace = this.trace;
    void child.started.then(() => trace.push('child ready'), error => trace.push(`child startup error: ${String(error)}`));
    void child.exited.then(exit => trace.push(`child exit: ${exit.code}`));
    return { ...child, stderr: (async function* () {
      for await (const chunk of child.stderr) {
        trace.push(`stderr: ${Buffer.from(chunk).toString('utf8').slice(0, 2048)}`);
        yield chunk;
      }
    })() };
  }
}

function phase<T>(handle: TracedHandle, name: string, promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`${name} timed out. ${handle.trace.join(' | ')}`)), timeoutMs);
    void promise.then(value => {
      clearTimeout(timeout);
      resolve(value);
    }, error => {
      clearTimeout(timeout);
      reject(new Error(`${name} failed: ${String(error)}. ${handle.trace.join(' | ')}`));
    });
  });
}

async function waitForApproval(handle: TracedHandle, opened: Promise<void>): Promise<void> {
  const approval = Promise.race([opened, handle.completed.then(exit => {
    throw new Error(`CLI exited with code ${exit.code} before opening an approval.`);
  })]);
  // Process creation precedes CLI initialization. The IPC request can also
  // arrive before the queued event reaches the parent through stdout.
  await phase(handle, 'CLI startup', Promise.race([handle.toolQueued, approval]), 60_000);
  await phase(handle, 'Approval request', approval, 5_000);
}

describe.each(['1.53.0', '1.66.0', '1.88.5'])('Command Code %s Safe process guard', version => {
  // Process startup has its own deadline; approval behavior starts after readiness.
  jest.setTimeout(120_000);
  let directory: string;
  let handles: TracedHandle[];
  beforeEach(() => {
    handles = [];
    directory = mkdtempSync(join(tmpdir(), 'gcc-test-'));
    mkdirSync(join(directory, 'dist'));
    writeFileSync(join(directory, 'package.json'), JSON.stringify({ name: 'command-code', version }));
    writeFileSync(join(directory, 'dist/index.mjs'), CLI);
    writeFileSync(join(directory, 'Note.md'), 'OLD');
  });
  afterEach(async () => {
    for (const handle of handles) {
      await phase(handle, 'Forced termination', handle.terminate('forced'), 5_000);
      await phase(handle, 'Output drain', handle.completed.catch(() => undefined), 5_000);
      if (!await handle.confirmTerminated()) throw new Error(`Process tree remained live. ${handle.trace.join(' | ')}`);
    }
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const contents = () => readFileSync(join(directory, 'Note.md'), 'utf8');
  const start = (approve: CommandcodeApprovalHandler, scenario = '') => {
    const trace: string[] = [];
    let markToolQueued!: () => void;
    const toolQueued = new Promise<void>(resolve => { markToolQueued = resolve; });
    const command = join(directory, 'dist/index.mjs');
    const processHandle = new NodeCommandcodeProcessRunner(new TracingProcessAdapter(trace)).start({
      command, cwd: directory,
      environment: { ...commandcodeEnvironment({}, command), GUARD_SCENARIO: scenario, NODE_DEBUG: 'net' },
      prompt: 'Edit Note.md', permissionMode: 'normal',
    }, event => {
      trace.push(`event: ${String(event.type)}`);
      if (event.type === 'tool_queued') markToolQueued();
    }, () => undefined, async (request, signal) => {
      trace.push('approval opened');
      try {
        const allowed = await approve(request, signal);
        trace.push(`approval answered: ${allowed}`);
        return allowed;
      } catch (error) {
        trace.push(`approval handler failed: ${String(error)}`);
        throw error;
      }
    });
    const handle = { ...processHandle, trace, toolQueued };
    void handle.started.then(() => trace.push('started'), error => trace.push(`startup error: ${String(error)}`));
    void handle.completed.then(exit => trace.push(`completed: ${exit.code}`), error => trace.push(`completion error: ${String(error)}`));
    handles.push(handle);
    return handle;
  };

  it.each([true, false])('waits for an explicit answer before writing: allow=%s', async allow => {
    let answer!: (allow: boolean) => void;
    let opened!: () => void;
    const waiting = new Promise<void>(resolve => { opened = resolve; });
    const handle = start(async tool => {
      expect(tool.input.file_path).toBe('Note.md');
      opened();
      return new Promise(resolve => { answer = resolve; });
    });
    try {
      await waitForApproval(handle, waiting);
      expect(contents()).toBe('OLD');
      answer(allow);
      expect((await phase(handle, 'CLI completion', handle.completed, 15_000)).code).toBe(0);
      expect(contents()).toBe(allow ? 'NEW' : 'OLD');
    } finally { await handle.terminate('forced'); }
  });

  it('launches the verified Node executable directly inside the owned process tree', async () => {
    const launch = jest.spyOn(NodeLocalShellProcessAdapter.prototype, 'launch');
    const handle = start(async () => true);
    try {
      expect(launch).toHaveBeenCalledWith(expect.objectContaining({ windowsInvocationMode: 'direct' }));
      expect((await handle.completed).code).toBe(0);
    } finally {
      await handle.terminate('forced');
      launch.mockRestore();
    }
  });

  it.each(['missing', 'skipped'])('stops before execution if the approval mod is %s', async scenario => {
    const approve = jest.fn(async () => true);
    const handle = start(approve, scenario);
    try {
      expect((await handle.completed).code).not.toBe(0);
      expect(approve).not.toHaveBeenCalled();
      expect(contents()).toBe('OLD');
    } finally { await handle.terminate('forced'); }
  });

  it('denies when the approval handler fails', async () => {
    const handle = start(async () => { throw new Error('view detached'); });
    try { await handle.completed; expect(contents()).toBe('OLD'); }
    finally { await handle.terminate('forced'); }
  });

  it.each(['agent', 'codemode'])('blocks %s before it can delegate unguarded tool execution', async scenario => {
    const approve = jest.fn(async () => true);
    const handle = start(approve, scenario);
    try {
      expect((await handle.completed).code).toBe(0);
      expect(approve).not.toHaveBeenCalled();
      expect(contents()).toBe('OLD');
      expect(handle.trace).toContain('event: tool_hook_blocked');
    } finally { await handle.terminate('forced'); }
  });

  it('serializes approvals from a parallel native tool batch', async () => {
    let active = 0, maximum = 0, calls = 0;
    const handle = start(async () => {
      calls++; active++; maximum = Math.max(maximum, active);
      await new Promise(resolve => setTimeout(resolve, 25));
      active--;
      return true;
    }, 'parallel');
    try {
      expect((await handle.completed).code).toBe(0);
      expect(calls).toBe(2);
      expect(maximum).toBe(1);
    } finally { await handle.terminate('forced'); }
  });

  it.each(['1.66.1', '1.88.6', '9.0.0'])('refuses unverified CLI %s without executing it', unsupportedVersion => {
    writeFileSync(join(directory, 'package.json'), JSON.stringify({ name: 'command-code', version: unsupportedVersion }));
    expect(() => start(async () => true)).toThrow('Safe mode requires');
    expect(contents()).toBe('OLD');
  });

  it('cancels a pending approval and cannot accept a late allowance', async () => {
    let opened!: () => void;
    const waiting = new Promise<void>(resolve => { opened = resolve; });
    let answer!: (allow: boolean) => void;
    const handle = start(async () => { opened(); return new Promise(resolve => { answer = resolve; }); });
    await waitForApproval(handle, waiting);
    await handle.terminate('forced');
    answer(true);
    await handle.completed;
    expect(contents()).toBe('OLD');
  });
});

