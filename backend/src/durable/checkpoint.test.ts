import test from 'node:test';
import assert from 'node:assert';
import { CheckpointStore } from './checkpoint.js';

test('CheckpointStore saves, loads, and clears state successfully', () => {
  const store = new CheckpointStore();
  store.clear();

  assert.strictEqual(store.exists(), false);
  assert.strictEqual(store.load(), null);

  const mockState = {
    runId: 'test-run-123',
    repoPath: '.',
    status: 'running',
    currentStepIndex: 1,
    completedAgents: ['scout'],
    findings: [
      {
        id: 'f1',
        agentId: 'scout',
        category: 'stale',
        severity: 'medium',
        title: 'Unused file',
        description: 'temp.txt is unused'
      }
    ],
    lastUpdated: new Date().toISOString()
  };

  store.save(mockState as Parameters<typeof store.save>[0]);
  assert.strictEqual(store.exists(), true);

  const runnerLoaded = store.load();
  assert.notStrictEqual(runnerLoaded, null);
  assert.strictEqual(runnerLoaded?.runId, 'test-run-123');
  assert.strictEqual(runnerLoaded?.currentStepIndex, 1);
  assert.deepStrictEqual(runnerLoaded?.completedAgents.length, 1);
  assert.strictEqual(runnerLoaded?.findings.length, 1);

  store.clear();
  assert.strictEqual(store.exists(), false);
});
