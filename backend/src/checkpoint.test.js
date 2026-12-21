import fs from 'fs';
import path from 'path';
import assert from 'assert';

const STATE_DIR = path.resolve(process.cwd(), '.graveyard-state');
const STATE_FILE = path.join(STATE_DIR, 'run-checkpoint.json');

class CheckpointStore {
  ensureDir() {
    if (!fs.existsSync(STATE_DIR)) {
      fs.mkdirSync(STATE_DIR, { recursive: true });
    }
  }

  save(state) {
    this.ensureDir();
    const payload = {
      ...state,
      lastUpdated: new Date().toISOString()
    };
    fs.writeFileSync(STATE_FILE, JSON.stringify(payload, null, 2), 'utf-8');
  }

  load() {
    if (!fs.existsSync(STATE_FILE)) {
      return null;
    }
    try {
      const content = fs.readFileSync(STATE_FILE, 'utf-8');
      return JSON.parse(content);
    } catch (err) {
      console.error('Failed to load checkpoint:', err);
      return null;
    }
  }

  clear() {
    if (fs.existsSync(STATE_FILE)) {
      fs.unlinkSync(STATE_FILE);
    }
  }

  exists() {
    return fs.existsSync(STATE_FILE);
  }
}

function runTests() {
  console.log('Running CheckpointStore ES Module tests...');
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

  store.save(mockState);
  assert.strictEqual(store.exists(), true);

  const runnerLoaded = store.load();
  assert.notStrictEqual(runnerLoaded, null);
  assert.strictEqual(runnerLoaded.runId, 'test-run-123');
  assert.strictEqual(runnerLoaded.currentStepIndex, 1);
  assert.strictEqual(runnerLoaded.completedAgents.length, 1);
  assert.strictEqual(runnerLoaded.findings.length, 1);

  store.clear();
  assert.strictEqual(store.exists(), false);
  console.log('All CheckpointStore ES Module tests passed successfully!');
}

runTests();
