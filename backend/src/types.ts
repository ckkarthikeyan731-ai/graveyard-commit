export interface Finding {
  id: string;
  agentId: string;
  category: 'stale' | 'security' | 'hygiene' | 'dependency' | 'todo';
  severity: 'low' | 'medium' | 'high' | 'critical';
  title: string;
  description: string;
  file?: string;
  line?: number;
  remediationSnippet?: string;
}

export interface AuditReport {
  repoPath: string;
  timestamp: string;
  score: number;
  findings: Finding[];
  remediationPlan: {
    steps: {
      id: string;
      title: string;
      description: string;
      command?: string;
      risk: 'low' | 'medium' | 'high';
      estimatedImpact: string;
    }[];
  };
}

export interface CheckpointState {
  runId: string;
  repoPath: string;
  status: 'idle' | 'running' | 'crashed' | 'resuming' | 'completed' | 'failed';
  currentStepIndex: number;
  completedAgents: string[];
  findings: Finding[];
  report?: AuditReport;
  lastUpdated: string;
}
