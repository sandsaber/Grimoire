import { TestDurableStorage } from '@test/unit/core/persistence/TestDurableStorage';

import { EXECUTION_RUNS_PATH, EXECUTION_SESSIONS_PATH } from '@/core/execution/ExecutionControlPaths';
import { ExecutionControlRepositories } from '@/core/execution/ExecutionControlRepositories';
import { ExecutionControlTransactionCoordinator } from '@/core/execution/ExecutionControlTransactionCoordinator';
import { executionSessionId, sessionInstanceId } from '@/core/execution/ExecutionIds';
import { ExecutionLifecycleRegistry } from '@/core/execution/ExecutionLifecycleRegistry';
import { DeterministicFakeBackend } from '@/core/execution/testing/DeterministicFakeBackend';

/**
 * Persistence decision D5, enforced.
 *
 * A control record written by a newer build must open read-only and surface a
 * migration-required state — never be guessed at, downgraded, or discarded.
 * Before this, every startup read went through a helper that threw on such a
 * record, so a single newer record made the registry fail to start. That is the
 * exact path a user takes when a shipped flip is reverted, which is the
 * scenario the revert-safety rule exists for.
 */
describe('control store migration requirement', () => {
  function createRegistry(storage: TestDurableStorage): ExecutionLifecycleRegistry {
    let ordinal = 0;
    const now = (): number => 1_000;
    const repositories = new ExecutionControlRepositories(storage, now);
    const registry = new ExecutionLifecycleRegistry({
      repositories,
      controlTransactions: new ExecutionControlTransactionCoordinator(
        storage,
        repositories,
        { now },
      ),
      nextTransactionId: () => `tx-${(++ordinal).toString(16).padStart(32, '0')}`,
      now,
      scheduler: { setTimeout: () => undefined, clearTimeout: () => undefined },
      shutdownGracePeriodMs: 10,
    });
    registry.registerBackend({
      backend: new DeterministicFakeBackend({
        sessionInstanceIdFactory: () => sessionInstanceId(`si-${'1'.repeat(32)}`),
        now,
      }),
    });
    return registry;
  }

  async function writeFutureRun(storage: TestDurableStorage): Promise<void> {
    await storage.writeAtomic(
      `${EXECUTION_RUNS_PATH}/run-${'3'.repeat(32)}.json`,
      JSON.stringify({
        schemaVersion: 99,
        recordId: `run-${'3'.repeat(32)}`,
        revision: 1,
        updatedAt: 1_000,
        payload: { writtenBy: 'a newer build' },
      }),
    );
  }

  const sessionId = `es-${'4'.repeat(32)}`;
  const originalPath = `${EXECUTION_SESSIONS_PATH}/${sessionId}.json`;
  const copyPath = `${EXECUTION_SESSIONS_PATH}/${sessionId}-DESKTOP-01.json`;
  const session = {
    schemaVersion: 1, recordId: sessionId, revision: 5, updatedAt: 500,
    payload: {
      executionSessionId: sessionId, sessionInstanceId: `si-${'5'.repeat(32)}`,
      backendId: 'offline', backendGeneration: 1,
      owner: { kind: 'conversation', ownerId: 'conversation-1' },
      status: 'active', runIds: [], lastSequence: 2, acceptedEventIds: ['a', 'b'],
      createdAt: 100, updatedAt: 500,
    },
  };
  const earlier = {
    ...session, revision: 3, updatedAt: 300,
    payload: {
      ...session.payload, sessionInstanceId: `si-${'6'.repeat(32)}`,
      lastSequence: 1, acceptedEventIds: ['a'], updatedAt: 300,
    },
  };

  it.each([earlier, session])('opens with a synced sibling at revision $revision without touching it', async copy => {
    const storage = new TestDurableStorage();
    storage.seed(originalPath, JSON.stringify(session));
    storage.seed(copyPath, JSON.stringify(copy));
    const registry = createRegistry(storage);
    await registry.start();
    expect(registry.getMigrationRequirement()).toBeNull();
    const records = new ExecutionControlRepositories(storage);
    expect(await records.sessions.listRecordIds()).toEqual([sessionId]);
    expect(await records.sessions.read(sessionId)).toMatchObject({ record: { revision: 5 } });
    expect(storage.get(copyPath)).toBe(JSON.stringify(copy));
    expect((await records.sessions.read(sessionId + '-DESKTOP-01')).kind).toBe('corrupt');
  });

  it.each([
    ['invalid JSON', '{'],
    ['future schema', JSON.stringify({ ...earlier, schemaVersion: 99 })],
    ['wrong envelope', JSON.stringify({ ...earlier, recordId: 'other' })],
    ['invalid payload', JSON.stringify({ ...earlier, payload: {} })],
    ['different session', JSON.stringify({ ...earlier, payload: { ...earlier.payload, executionSessionId: `es-${'7'.repeat(32)}` } })],
    ['later timestamp', JSON.stringify({ ...earlier, updatedAt: 600 })],
    ['newer copy', JSON.stringify({ ...earlier, revision: 6 })],
    ['concurrent edit', JSON.stringify({ ...earlier, revision: 5 })],
  ])('does not suppress a device suffix with %s', async (_label, raw) => {
    const storage = new TestDurableStorage();
    storage.seed(originalPath, JSON.stringify(session));
    storage.seed(copyPath, raw);
    const registry = createRegistry(storage);
    await registry.start();
    expect(registry.getMigrationRequirement()).not.toBeNull();
    expect(storage.get(copyPath)).toBe(raw);
  });

  it('keeps the protection when only the device copy is present', async () => {
    const storage = new TestDurableStorage();
    storage.seed(copyPath, JSON.stringify(earlier));
    const registry = createRegistry(storage);
    await registry.start();
    expect(registry.getMigrationRequirement()?.recordKind).toBe('corrupt');
  });

  it('starts read-only instead of throwing when a record is from the future', async () => {
    const storage = new TestDurableStorage();
    await writeFutureRun(storage);
    const registry = createRegistry(storage);

    await expect(registry.start()).resolves.toBeUndefined();

    const requirement = registry.getMigrationRequirement();
    expect(requirement?.recordKind).toBe('future');
    expect(requirement?.detail).toContain('99');
  });

  it('refuses new work while migration is required', async () => {
    const storage = new TestDurableStorage();
    await writeFutureRun(storage);
    const registry = createRegistry(storage);
    await registry.start();

    await expect(
      registry.createSession({
        backendId: new DeterministicFakeBackend({
          sessionInstanceIdFactory: () => sessionInstanceId(`si-${'2'.repeat(32)}`),
          now: () => 1_000,
        }).descriptor.backendId,
        executionSessionId: executionSessionId(`es-${'1'.repeat(32)}`),
        owner: { kind: 'conversation', ownerId: 'conversation-1' },
      }),
    ).rejects.toThrow(/requires migration/);
  });

  it('leaves the unreadable record untouched', async () => {
    const storage = new TestDurableStorage();
    await writeFutureRun(storage);
    const path = `${EXECUTION_RUNS_PATH}/run-${'3'.repeat(32)}.json`;
    const before = await storage.read(path);

    await createRegistry(storage).start();

    // Read-only means read-only: a build that cannot understand the record has
    // no business rewriting it.
    expect(await storage.read(path)).toBe(before);
  });

  it('starts normally when the store is readable', async () => {
    const registry = createRegistry(new TestDurableStorage());

    await registry.start();

    expect(registry.getMigrationRequirement()).toBeNull();
  });
});
