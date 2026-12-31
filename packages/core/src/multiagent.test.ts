import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {
  AgentCoordinator,
  DagScheduler,
  ExecutionBroker,
  FileOwnershipManager,
  getDefaultConfig,
  ModelRegistry,
  PermissionManager,
  ResourceInferenceQueue,
  shouldUseMultiAgent,
} from './index.js';

describe('@nexora/core multi-agent framework', () => {
  it('detects circular dependencies in DAG and schedules ready waves in order', () => {
    assert.throws(
      () =>
        new DagScheduler([
          { id: 'a', title: 'A', role: 'backend', objective: 'A', dependencies: ['b'], ownedPaths: ['a'] },
          { id: 'b', title: 'B', role: 'frontend', objective: 'B', dependencies: ['a'], ownedPaths: ['b'] },
        ]),
      /Circular dependency/,
    );

    const dag = new DagScheduler([
      { id: 'be', title: 'Backend', role: 'backend', objective: 'API', dependencies: [], ownedPaths: ['backend'] },
      { id: 'fe', title: 'Frontend', role: 'frontend', objective: 'UI', dependencies: [], ownedPaths: ['frontend'] },
      { id: 'qa', title: 'QA', role: 'qa', objective: 'Test', dependencies: ['be', 'fe'], ownedPaths: ['tests'] },
    ]);

    assert.equal(dag.getReadyTasks().length, 2);
    dag.markStatus('be', 'completed');
    assert.equal(dag.getReadyTasks().length, 1); // only fe is queued; qa still waits for fe
    dag.markStatus('fe', 'completed');
    const ready2 = dag.getReadyTasks();
    assert.equal(ready2.length, 1);
    assert.equal(ready2[0].id, 'qa');
    dag.markStatus('qa', 'completed');
    assert.deepEqual(dag.getProgress(), { completed: 3, total: 3, failed: 0 });
  });

  it('prevents concurrent file-edit conflicts and enforces owned paths', () => {
    const own = new FileOwnershipManager();
    assert.equal(own.claimScope('a1', ['backend']).ok, true);
    assert.equal(own.claimScope('a2', ['backend/routes']).ok, false);
    assert.equal(own.claimScope('a2', ['frontend']).ok, true);

    assert.equal(own.canWrite('a1', 'backend/server.js', ['backend']).allowed, true);
    assert.equal(own.canWrite('a1', 'frontend/index.html', ['backend']).allowed, false);

    own.releaseAgent('a1');
    assert.equal(own.claimScope('a3', ['backend']).ok, true);
  });

  it('serializes shared local model inference via ResourceInferenceQueue', async () => {
    const queue = new ResourceInferenceQueue(1);
    const order: string[] = [];

    await queue.acquire('a1', 1);
    order.push('a1_start');

    const p2 = queue.acquire('a2', 2).then(() => {
      order.push('a2_start');
      queue.release('a2');
    });

    assert.equal(queue.getSnapshot().activeInferences, 1);
    assert.equal(queue.getSnapshot().queuedInferences, 1);

    order.push('a1_end');
    queue.release('a1');
    await p2;

    assert.deepEqual(order, ['a1_start', 'a1_end', 'a2_start']);
  });

  it('spawns, messages, cancels, and enforces limits via AgentCoordinator & delegation tools', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'nexora-ma-'));
    const cfg = { ...getDefaultConfig(), maxTotalAgents: 2, maxDelegationDepth: 2 };
    const perms = new PermissionManager(tmp);
    await perms.init();
    const coord = new AgentCoordinator(cfg, new ModelRegistry(cfg), perms);
    const broker = new ExecutionBroker(perms);
    coord.registerDelegationTools(broker, 0);

    const ctx = {
      workspaceRoot: tmp,
      sessionId: 's1',
      mode: 'agent' as const,
      profile: 'workspace-rw' as const,
      offlineMode: true,
      requestApproval: async () => ({ scope: 'allow_once' as const, decidedBy: 'policy' as const }),
    };

    const sp1 = await broker.execute(
      {
        id: 'c1',
        name: 'spawn_agent',
        arguments: { name: 'BE', role: 'backend', objective: 'Build API', ownedPaths: ['backend'] },
      },
      ctx,
    );
    assert.equal(sp1.ok, true);
    const a1Id = (sp1.data as { id: string }).id;

    const msgRes = await broker.execute(
      {
        id: 'c2',
        name: 'send_agent_message',
        arguments: { toAgentId: a1Id, type: 'interface_contract', content: 'GET /api/products' },
      },
      ctx,
    );
    assert.equal(msgRes.ok, true);
    assert.equal(coord.getAgent(a1Id)?.conversationMessages.length, 1);

    const cancelRes = await broker.execute(
      { id: 'c3', name: 'cancel_agent', arguments: { agentId: a1Id } },
      ctx,
    );
    assert.equal(cancelRes.ok, true);
    assert.equal(coord.getAgent(a1Id)?.status, 'cancelled');

    // Enforce maxTotalAgents = 2
    await broker.execute(
      {
        id: 'c4',
        name: 'spawn_agent',
        arguments: { name: 'FE', role: 'frontend', objective: 'Build UI', ownedPaths: ['frontend'] },
      },
      ctx,
    );
    const overLimit = await broker.execute(
      {
        id: 'c5',
        name: 'spawn_agent',
        arguments: { name: 'QA', role: 'qa', objective: 'Test', ownedPaths: ['tests'] },
      },
      ctx,
    );
    assert.equal(overLimit.ok, false);

    assert.equal(shouldUseMultiAgent('Create a single hello.html file', 'auto'), false);
    // Keywords alone used to start several agents on a machine that runs one model at a time.
    assert.equal(
      shouldUseMultiAgent('Build a full-stack e-commerce app with backend API, frontend storefront, and QA tests', 'auto'),
      false,
    );
    assert.equal(shouldUseMultiAgent('Use multiple agents to build a full-stack shop', 'auto'), true);
    assert.equal(shouldUseMultiAgent('Build a full-stack shop', 'multi'), true);

    await fs.rm(tmp, { recursive: true, force: true });
  });
});
