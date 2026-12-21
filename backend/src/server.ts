import express from 'express';
import cors from 'cors';
import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import path from 'path';
import { CheckpointStore } from './durable/checkpoint.js';
import { AgentOrchestrator } from './crew/orchestrator.js';
import { CheckpointState, Finding } from './types.js';

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

const checkpointStore = new CheckpointStore();
const orchestrator = new AgentOrchestrator();

let currentState: CheckpointState = checkpointStore.load() || {
  runId: 'run-' + Date.now(),
  repoPath: '.',
  status: 'idle',
  currentStepIndex: 0,
  completedAgents: [],
  findings: [],
  lastUpdated: new Date().toISOString()
};

function broadcast(data: any) {
  const msg = JSON.stringify(data);
  wss.clients.forEach(client => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(msg);
    }
  });
}

// API Endpoints
app.get('/api/state', (req, res) => {
  res.json(currentState);
});

app.post('/api/audit/start', async (req, res) => {
  const { repoPath = '.' } = req.body;
  currentState = {
    runId: 'run-' + Date.now(),
    repoPath,
    status: 'running',
    currentStepIndex: 1,
    completedAgents: [],
    findings: [],
    lastUpdated: new Date().toISOString()
  };
  checkpointStore.save(currentState);
  broadcast({ type: 'STATE_UPDATE', state: currentState });

  res.json({ success: true, state: currentState });

  // Execute background pipeline asynchronously
  executePipeline(repoPath).catch(err => {
    console.error('Pipeline execution error:', err);
    currentState.status = 'failed';
    checkpointStore.save(currentState);
    broadcast({ type: 'STATE_UPDATE', state: currentState });
  });
});

app.post('/api/audit/crash', (req, res) => {
  // Simulate crash by marking status crashed and saving checkpoint
  currentState.status = 'crashed';
  checkpointStore.save(currentState);
  broadcast({ type: 'STATE_UPDATE', state: currentState });
  res.json({ success: true, message: 'Simulated crash triggered!', state: currentState });
});

app.post('/api/audit/resume', async (req, res) => {
  const saved = checkpointStore.load();
  if (!saved) {
    return res.status(400).json({ success: false, error: 'No checkpoint found to resume from.' });
  }

  currentState = {
    ...saved,
    status: 'resuming',
    lastUpdated: new Date().toISOString()
  };
  checkpointStore.save(currentState);
  broadcast({ type: 'STATE_UPDATE', state: currentState });

  res.json({ success: true, state: currentState });

  // Resume pipeline from currentStepIndex
  executePipeline(currentState.repoPath, currentState.currentStepIndex, currentState.completedAgents, currentState.findings).catch(err => {
    console.error('Resume pipeline error:', err);
    currentState.status = 'failed';
    checkpointStore.save(currentState);
    broadcast({ type: 'STATE_UPDATE', state: currentState });
  });
});

async function executePipeline(repoPath: string, startIndex = 1, initialCompleted: string[] = [], initialFindings: Finding[] = []) {
  let findings = [...initialFindings];
  let completedAgents = [...initialCompleted];

  // Step 1: Scout
  if (startIndex <= 1 && !completedAgents.includes('scout')) {
    currentState.currentStepIndex = 1;
    currentState.status = 'running';
    checkpointStore.save(currentState);
    broadcast({ type: 'STATE_UPDATE', state: currentState });

    await new Promise(r => setTimeout(r, 1200)); // Simulated thinking delay
    const scoutFindings = await orchestrator.runScout(repoPath);
    findings = [...findings, ...scoutFindings];
    completedAgents.push('scout');

    currentState.findings = findings;
    currentState.completedAgents = completedAgents;
    checkpointStore.save(currentState);
    broadcast({ type: 'STATE_UPDATE', state: currentState });
  }

  // Step 2: Security & Hygiene Auditor
  if (startIndex <= 2 && !completedAgents.includes('security')) {
    currentState.currentStepIndex = 2;
    currentState.status = 'running';
    checkpointStore.save(currentState);
    broadcast({ type: 'STATE_UPDATE', state: currentState });

    await new Promise(r => setTimeout(r, 1400));
    const securityFindings = await orchestrator.runSecurityAuditor(repoPath);
    findings = [...findings, ...securityFindings];
    completedAgents.push('security');

    currentState.findings = findings;
    currentState.completedAgents = completedAgents;
    checkpointStore.save(currentState);
    broadcast({ type: 'STATE_UPDATE', state: currentState });
  }

  // Step 3: Remediation Planner
  if (startIndex <= 3 && !completedAgents.includes('planner')) {
    currentState.currentStepIndex = 3;
    currentState.status = 'running';
    checkpointStore.save(currentState);
    broadcast({ type: 'STATE_UPDATE', state: currentState });

    await new Promise(r => setTimeout(r, 1000));
    const report = await orchestrator.runRemediationPlanner(repoPath, findings);
    completedAgents.push('planner');

    currentState.findings = findings;
    currentState.completedAgents = completedAgents;
    currentState.report = report;
    currentState.status = 'completed';
    currentState.currentStepIndex = 3;
    checkpointStore.save(currentState);
    broadcast({ type: 'STATE_UPDATE', state: currentState });
  }
}

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log(`Graveyard Commit backend running on port ${PORT}`);
});
