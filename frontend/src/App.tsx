import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import './index.css';

/* ============================================================================
   TYPES & NORMALIZATION
   ============================================================================ */

type NavView = 'overview' | 'pipeline' | 'findings' | 'checkpoint' | 'system';
type Severity = 'critical' | 'high' | 'medium' | 'low';
type RunStatus = 'idle' | 'running' | 'crashed' | 'resuming' | 'completed' | 'failed';
type StageStatus = 'idle' | 'running' | 'completed' | 'crashed';
type ConsoleTab = 'stream' | 'json' | 'recovery';
type FindingResolution = 'open' | 'approved' | 'dismissed';

interface Finding {
  id: string;
  agentId: string;
  category: string;
  severity: Severity;
  title: string;
  description: string;
  filePath: string;
  fixCommand: string;
  line?: number;
}

interface CheckpointState {
  runId: string | null;
  repoPath: string;
  status: RunStatus;
  currentStepIndex: number;
  completedAgents: string[];
  findings: Finding[];
  lastUpdated: string | null;
}

interface LogEntry {
  id: number;
  time: string;
  level: 'info' | 'ok' | 'warn' | 'err';
  message: string;
}

interface ToastItem {
  id: number;
  level: 'info' | 'ok' | 'warn' | 'err';
  message: string;
}

interface StageMeta {
  id: string;
  stepIndex: number;
  code: string;
  title: string;
  shortTitle: string;
  description: string;
  capabilities: string[];
  baseMs: number;
  hash: string;
}

const API_PRIMARY = 'http://localhost:3001';

const STAGES: StageMeta[] = [
  {
    id: 'scout',
    stepIndex: 0,
    code: 'STAGE 01',
    title: 'Stale Branch & Dead Code Scout',
    shortTitle: 'Dead Code Scout',
    description: 'Walks repository tree for TODO/FIXME debt, stale modules, and oversized blobs.',
    capabilities: ['AST Debt Scanner', 'Blob Threshold >500KB', 'Orphaned File Index'],
    baseMs: 420,
    hash: 'sha256:9f2c…a81e',
  },
  {
    id: 'auditor',
    stepIndex: 1,
    code: 'STAGE 02',
    title: 'Security & Hygiene Auditor',
    shortTitle: 'Security Auditor',
    description: 'Inspects secret leak patterns, .gitignore exclusions, and LICENSE compliance.',
    capabilities: ['Entropy Secret Rules', '.gitignore Policy Gate', 'License Verification'],
    baseMs: 680,
    hash: 'sha256:3d7b…44c0',
  },
  {
    id: 'planner',
    stepIndex: 2,
    code: 'STAGE 03',
    title: 'Remediation Planner',
    shortTitle: 'Remediation Planner',
    description: 'Ranks risk vectors and emits copyable shell fixes behind human approval gates.',
    capabilities: ['Weighted Risk Scoring', 'Patch Synthesis', 'Approval Gate Lock'],
    baseMs: 510,
    hash: 'sha256:c18a…7f92',
  },
];

const DEMO_FINDINGS: Finding[] = [
  {
    id: 'SEC-001',
    agentId: 'auditor',
    category: 'Secret Hygiene',
    severity: 'critical',
    title: 'Potential API credential pattern detected in source file',
    description:
      'Regex and Shannon-entropy checks flagged a hardcoded token-shaped literal outside environment configuration. Rotate the secret immediately and load it via process.env.',
    filePath: 'backend/src/config/runtime.ts',
    line: 42,
    fixCommand: 'git rm --cached .env && echo ".env*" >> .gitignore',
  },
  {
    id: 'SEC-002',
    agentId: 'auditor',
    category: 'Git Hygiene',
    severity: 'high',
    title: 'Runtime checkpoint artifacts missing strict .gitignore rule',
    description:
      'Durable run state files under .graveyard-state/ can leak local absolute paths or uncommitted scan metadata if accidentally staged.',
    filePath: '.gitignore',
    line: 14,
    fixCommand: 'Add-Content .gitignore "`n.graveyard-state/"',
  },
  {
    id: 'HYG-003',
    agentId: 'scout',
    category: 'Technical Debt',
    severity: 'high',
    title: 'Deferred error-handling TODO in crash recovery path',
    description:
      'Unresolved TODO marker guards atomic checkpoint replacement. Abrupt SIGKILL during partial writes could produce a truncated JSON snapshot.',
    filePath: 'backend/src/durable/checkpoint.ts',
    line: 87,
    fixCommand: 'rg -n "TODO|FIXME" backend/src/durable/',
  },
  {
    id: 'BLB-004',
    agentId: 'scout',
    category: 'Bundle Hygiene',
    severity: 'medium',
    title: 'Uncompressed static fixture exceeding repository threshold',
    description:
      'Oversized binary or generated dist snapshot inflates clone size and slows CI checkout steps.',
    filePath: 'frontend/dist/assets/bundle.js',
    line: 1,
    fixCommand: 'git ls-files -z | xargs -0 du -h | sort -hr | head -n 10',
  },
  {
    id: 'LIC-005',
    agentId: 'planner',
    category: 'Compliance',
    severity: 'medium',
    title: 'Package license metadata missing explicit SPDX identifier',
    description:
      'Automated compliance tooling recommends matching LICENSE file headers with the root package.json license field.',
    filePath: 'package.json',
    line: 6,
    fixCommand: 'npm pkg set license=MIT',
  },
  {
    id: 'DEBT-006',
    agentId: 'scout',
    category: 'Code Debt',
    severity: 'low',
    title: 'Stale FIXME comment left from initial scaffolding phase',
    description:
      'Minor cleanup comment remains in unit test assertions after migrating compiled test output to backend/dist/.',
    filePath: 'backend/src/durable/checkpoint.test.ts',
    line: 28,
    fixCommand: 'npm test',
  },
];

function nowTime(): string {
  return new Date().toLocaleTimeString('en-US', { hour12: false });
}

function safeTimeLabel(iso: string | null): string {
  if (!iso) return 'Not yet synced';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString('en-US', { hour12: false });
}

function normalizeSeverity(raw: unknown): Severity {
  const s = String(raw ?? 'low').toLowerCase();
  if (s.includes('crit')) return 'critical';
  if (s.includes('high')) return 'high';
  if (s.includes('med') || s.includes('mod')) return 'medium';
  return 'low';
}

function normalizeStatus(raw: unknown): RunStatus {
  const s = String(raw ?? 'idle').toLowerCase();
  if (s.includes('crash') || s.includes('abort') || s.includes('kill')) return 'crashed';
  if (s.includes('resum')) return 'resuming';
  if (s.includes('run') || s.includes('pend') || s.includes('progress')) return 'running';
  if (s.includes('comp') || s.includes('done') || s.includes('succ')) return 'completed';
  if (s.includes('fail') || s.includes('err')) return 'failed';
  return 'idle';
}

function normalizeFinding(raw: Record<string, unknown>, idx: number): Finding {
  const sev = normalizeSeverity(raw.severity ?? raw.level ?? raw.risk);
  const filePath = String(raw.filePath ?? raw.file ?? raw.path ?? raw.target ?? 'repository');
  const title = String(raw.title ?? raw.message ?? raw.summary ?? raw.issue ?? `Audit finding #${idx + 1}`);
  const fixCommand = String(
    raw.fixCommand ?? raw.command ?? raw.remediation ?? raw.action ?? `# Review ${filePath} and apply hygiene remediation`
  );
  return {
    id: String(raw.id ?? `FND-${String(idx + 1).padStart(3, '0')}`),
    agentId: String(raw.agentId ?? raw.agent ?? raw.stage ?? 'auditor'),
    category: String(raw.category ?? raw.rule ?? raw.type ?? 'Repository Hygiene'),
    severity: sev,
    title,
    description: String(
      raw.description ?? raw.details ?? raw.impact ?? 'Flagged during automated multi-agent repository hygiene inspection.'
    ),
    filePath,
    fixCommand,
    line: typeof raw.line === 'number' ? raw.line : undefined,
  };
}

function normalizeCheckpoint(payload: unknown, prev: CheckpointState): CheckpointState {
  if (!payload || typeof payload !== 'object') return prev;
  const root = payload as Record<string, unknown>;
  const src =
    (root.checkpoint && typeof root.checkpoint === 'object' ? (root.checkpoint as Record<string, unknown>) : null) ??
    (root.state && typeof root.state === 'object' ? (root.state as Record<string, unknown>) : null) ??
    root;

  const rawFindings = Array.isArray(src.findings) ? src.findings : prev.findings;
  const findings = rawFindings.map((f, idx) =>
    f && typeof f === 'object' ? normalizeFinding(f as Record<string, unknown>, idx) : normalizeFinding({}, idx)
  );
  const completedAgents = Array.isArray(src.completedAgents)
    ? src.completedAgents.map((a) => String(a))
    : prev.completedAgents;

  const status = normalizeStatus(src.status ?? prev.status);
  let stepIdx = typeof src.currentStepIndex === 'number' ? src.currentStepIndex : completedAgents.length;
  if (status === 'completed') stepIdx = 3;

  return {
    runId: src.runId ? String(src.runId) : prev.runId,
    repoPath: src.repoPath ? String(src.repoPath) : prev.repoPath,
    status,
    currentStepIndex: Math.max(0, Math.min(3, stepIdx)),
    completedAgents,
    findings,
    lastUpdated: src.lastUpdated ? String(src.lastUpdated) : prev.lastUpdated,
  };
}

/* ============================================================================
   CRISP INLINE SVG ICONS
   ============================================================================ */

function Icon({ name, size = 15 }: { name: string; size?: number }) {
  const props = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  switch (name) {
    case 'layers':
      return (
        <svg {...props} strokeWidth={2.1}>
          <path d="M12 2L2 7l10 5 10-5-10-5z" />
          <path d="M2 17l10 5 10-5" />
          <path d="M2 12l10 5 10-5" />
        </svg>
      );
    case 'grid':
      return (
        <svg {...props}>
          <rect x="3" y="3" width="7" height="7" rx="1.5" />
          <rect x="14" y="3" width="7" height="7" rx="1.5" />
          <rect x="14" y="14" width="7" height="7" rx="1.5" />
          <rect x="3" y="14" width="7" height="7" rx="1.5" />
        </svg>
      );
    case 'git':
      return (
        <svg {...props}>
          <circle cx="6" cy="6" r="3" />
          <circle cx="18" cy="6" r="3" />
          <circle cx="12" cy="18" r="3" />
          <path d="M6 9v2a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3V9" />
          <line x1="12" y1="14" x2="12" y2="15" />
        </svg>
      );
    case 'shield':
      return (
        <svg {...props}>
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
          <path d="M9 12l2 2 4-4" />
        </svg>
      );
    case 'alert':
      return (
        <svg {...props}>
          <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
          <line x1="12" y1="9" x2="12" y2="13" />
          <line x1="12" y1="17" x2="12.01" y2="17" />
        </svg>
      );
    case 'db':
      return (
        <svg {...props}>
          <ellipse cx="12" cy="5" rx="9" ry="3" />
          <path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3" />
          <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" />
        </svg>
      );
    case 'cpu':
      return (
        <svg {...props}>
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <rect x="9" y="9" width="6" height="6" />
          <line x1="9" y1="1" x2="9" y2="4" />
          <line x1="15" y1="1" x2="15" y2="4" />
          <line x1="9" y1="20" x2="9" y2="23" />
          <line x1="15" y1="20" x2="15" y2="23" />
          <line x1="20" y1="9" x2="23" y2="9" />
          <line x1="20" y1="14" x2="23" y2="14" />
          <line x1="1" y1="9" x2="4" y2="9" />
          <line x1="1" y1="14" x2="4" y2="14" />
        </svg>
      );
    case 'play':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
          <polygon points="6 3 20 12 6 21 6 3" />
        </svg>
      );
    case 'zap':
      return (
        <svg {...props}>
          <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
        </svg>
      );
    case 'refresh':
      return (
        <svg {...props}>
          <polyline points="23 4 23 10 17 10" />
          <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
        </svg>
      );
    case 'folder':
      return (
        <svg {...props}>
          <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
        </svg>
      );
    case 'search':
      return (
        <svg {...props}>
          <circle cx="11" cy="11" r="8" />
          <line x1="21" y1="21" x2="16.65" y2="16.65" />
        </svg>
      );
    case 'terminal':
      return (
        <svg {...props}>
          <polyline points="4 17 10 11 4 5" />
          <line x1="12" y1="19" x2="20" y2="19" />
        </svg>
      );
    case 'check':
      return (
        <svg {...props} strokeWidth={2.2}>
          <polyline points="20 6 9 17 4 12" />
        </svg>
      );
    case 'copy':
      return (
        <svg {...props}>
          <rect x="9" y="9" width="13" height="13" rx="2" />
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
        </svg>
      );
    case 'download':
      return (
        <svg {...props}>
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="7 10 12 15 17 10" />
          <line x1="12" y1="15" x2="12" y2="3" />
        </svg>
      );
    case 'x':
      return (
        <svg {...props}>
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      );
    case 'code':
      return (
        <svg {...props}>
          <polyline points="16 18 22 12 16 6" />
          <polyline points="8 6 2 12 8 18" />
        </svg>
      );
    case 'lock':
      return (
        <svg {...props}>
          <rect x="3" y="11" width="18" height="11" rx="2" />
          <path d="M7 11V7a5 5 0 0 1 10 0v4" />
        </svg>
      );
    case 'arrow-right':
      return (
        <svg {...props}>
          <line x1="5" y1="12" x2="19" y2="12" />
          <polyline points="12 5 19 12 12 19" />
        </svg>
      );
    case 'activity':
      return (
        <svg {...props}>
          <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
        </svg>
      );
    default:
      return <svg {...props}><circle cx="12" cy="12" r="8" /></svg>;
  }
}

/* ============================================================================
   CUSTOM DATA VISUALIZATIONS (PURE INLINE SVG)
   ============================================================================ */

function HealthGauge({ score }: { score: number }) {
  const size = 76;
  const cx = size / 2;
  const cy = size / 2;
  const r = 30;
  const circ = 2 * Math.PI * r;
  const offset = circ - (Math.max(0, Math.min(100, score)) / 100) * circ;
  const gradId = score >= 80 ? 'gHealthOk' : score >= 55 ? 'gHealthWarn' : 'gHealthCrit';

  const ticks = Array.from({ length: 24 }, (_, i) => {
    const angle = (i / 24) * 2 * Math.PI;
    return {
      x1: cx + Math.cos(angle) * 35.5,
      y1: cy + Math.sin(angle) * 35.5,
      x2: cx + Math.cos(angle) * 37.5,
      y2: cy + Math.sin(angle) * 37.5,
    };
  });

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ flexShrink: 0 }}>
      <defs>
        <linearGradient id="gHealthOk" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#34d399" />
          <stop offset="100%" stopColor="#06b6d4" />
        </linearGradient>
        <linearGradient id="gHealthWarn" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#fbbf24" />
          <stop offset="100%" stopColor="#f97316" />
        </linearGradient>
        <linearGradient id="gHealthCrit" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#fb7185" />
          <stop offset="100%" stopColor="#e11d48" />
        </linearGradient>
        <filter id="gaugeGlow" x="-25%" y="-25%" width="150%" height="150%">
          <feGaussianBlur stdDeviation="2.2" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      {ticks.map((t, i) => (
        <line key={i} x1={t.x1} y1={t.y1} x2={t.x2} y2={t.y2} stroke="rgba(148,163,184,0.22)" strokeWidth="1" />
      ))}
      <circle cx={cx} cy={cy} r={r} fill="none" stroke="rgba(148,163,184,0.12)" strokeWidth="6" />
      <circle
        cx={cx}
        cy={cy}
        r={r}
        fill="none"
        stroke={`url(#${gradId})`}
        strokeWidth="6"
        strokeLinecap="round"
        strokeDasharray={circ}
        strokeDashoffset={offset}
        transform={`rotate(-90 ${cx} ${cy})`}
        filter="url(#gaugeGlow)"
        style={{ transition: 'stroke-dashoffset 0.5s cubic-bezier(0.22, 1, 0.36, 1)' }}
      />
      <text
        x={cx}
        y={cy + 3}
        textAnchor="middle"
        fill="#f8fafc"
        fontSize="13.5"
        fontWeight="700"
        fontFamily="JetBrains Mono, monospace"
      >
        {score}%
      </text>
    </svg>
  );
}

function MiniSparkline({ points, color }: { points: number[]; color: string }) {
  const w = 88;
  const h = 34;
  const max = Math.max(1, ...points);
  const coords = points.map((p, i) => ({
    x: (i / Math.max(1, points.length - 1)) * w,
    y: h - 4 - (p / max) * (h - 9),
  }));
  const lineD = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const areaD = `${lineD} L${w},${h} L0,${h} Z`;
  const gradId = `sp-${color.replace('#', '')}`;

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ flexShrink: 0, overflow: 'visible' }}>
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.34" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={areaD} fill={`url(#${gradId})`} />
      <path d={lineD} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      {coords.length > 0 && (
        <circle cx={coords[coords.length - 1].x} cy={coords[coords.length - 1].y} r="2.6" fill={color} />
      )}
    </svg>
  );
}

function JsonHighlighter({ data }: { data: unknown }) {
  const formatted = JSON.stringify(data, null, 2);
  const lines = formatted.split('\n');

  const renderLine = (line: string) => {
    const match = line.match(/^(\s*)"([^"]+)":\s*(.*)$/);
    if (match) {
      const [, indent, key, rest] = match;
      let valNode: ReactNode = <span className="gc-json-punc">{rest}</span>;
      if (rest.startsWith('"')) valNode = <span className="gc-json-str">{rest}</span>;
      else if (/^-?\d/.test(rest)) valNode = <span className="gc-json-num">{rest}</span>;
      else if (/^(true|false|null)/.test(rest)) valNode = <span className="gc-json-bool">{rest}</span>;
      return (
        <>
          {indent}
          <span className="gc-json-key">"{key}"</span>
          <span className="gc-json-punc">: </span>
          {valNode}
        </>
      );
    }
    const trimmed = line.trim();
    if (trimmed.startsWith('"')) return <span className="gc-json-str">{line}</span>;
    return <span className="gc-json-punc">{line}</span>;
  };

  return (
    <div>
      {lines.map((line, i) => (
        <div key={i} className="gc-json-line">
          <span className="gc-json-ln">{i + 1}</span>
          <span style={{ whiteSpace: 'pre' }}>{renderLine(line)}</span>
        </div>
      ))}
    </div>
  );
}

/* ============================================================================
   MAIN ENTERPRISE CONSOLE
   ============================================================================ */

export default function App() {
  const [nav, setNav] = useState<NavView>('overview');
  const [repoPath, setRepoPath] = useState('.');
  const [consoleTab, setConsoleTab] = useState<ConsoleTab>('stream');
  const [severityFilter, setSeverityFilter] = useState<'all' | Severity>('all');
  const [search, setSearch] = useState('');
  const [selectedStage, setSelectedStage] = useState<number>(0);
  const [selectedFinding, setSelectedFinding] = useState<Finding | null>(null);
  const [resolutions, setResolutions] = useState<Record<string, FindingResolution>>({});
  const [demoMode, setDemoMode] = useState(false);
  const [backendOnline, setBackendOnline] = useState<boolean>(false);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const logSeq = useRef(3);
  const toastSeq = useRef(1);
  const apiBaseRef = useRef<string>(API_PRIMARY);

  const [state, setState] = useState<CheckpointState>({
    runId: null,
    repoPath: '.',
    status: 'idle',
    currentStepIndex: 0,
    completedAgents: [],
    findings: [],
    lastUpdated: null,
  });

  const [logs, setLogs] = useState<LogEntry[]>([
    { id: 1, time: nowTime(), level: 'info', message: 'Graveyard Commit control plane initialized on Vite (:5173)' },
    { id: 2, time: nowTime(), level: 'ok', message: 'Checkpoint persistence armed: .graveyard-state/run-checkpoint.json' },
  ]);

  const pushToast = useCallback((level: ToastItem['level'], message: string) => {
    const id = toastSeq.current++;
    setToasts((prev) => [...prev.slice(-3), { id, level, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3200);
  }, []);

  const pushLog = useCallback((level: LogEntry['level'], message: string) => {
    const id = logSeq.current++;
    setLogs((prev) => [{ id, time: nowTime(), level, message }, ...prev.slice(0, 60)]);
  }, []);

  const apiFetch = useCallback(async (path: string, init?: RequestInit) => {
    const primaryUrl = `${apiBaseRef.current}${path}`;
    try {
      return await fetch(primaryUrl, init);
    } catch {
      const altBase = apiBaseRef.current === '' ? API_PRIMARY : '';
      const res = await fetch(`${altBase}${path}`, init);
      apiBaseRef.current = altBase;
      return res;
    }
  }, []);

  const pollStatus = useCallback(async () => {
    if (demoMode) return;
    const t0 = performance.now();
    try {
      const res = await apiFetch('/api/audit/status');
      const rtt = Math.round(performance.now() - t0);
      if (!res.ok) {
        setBackendOnline(false);
        return;
      }
      setBackendOnline(true);
      setLatencyMs(rtt);
      const data = await res.json();
      setState((prev) => normalizeCheckpoint(data, prev));
    } catch {
      setBackendOnline(false);
      setLatencyMs(null);
    }
  }, [apiFetch, demoMode]);

  useEffect(() => {
    pollStatus();
    const timer = window.setInterval(pollStatus, 1800);
    return () => window.clearInterval(timer);
  }, [pollStatus]);

  // Global keyboard shortcuts (Ctrl+K, Esc)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setPaletteOpen(false);
        setSelectedFinding(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /* -------------------- ACTIONS -------------------- */

  const handleLoadSampleRun = () => {
    setDemoMode(true);
    setState({
      runId: 'run-demo-9f2c44a1',
      repoPath: repoPath || '.',
      status: 'completed',
      currentStepIndex: 3,
      completedAgents: ['scout', 'auditor', 'planner'],
      findings: DEMO_FINDINGS,
      lastUpdated: new Date().toISOString(),
    });
    pushLog('info', 'Preview snapshot loaded (6 synthetic findings across 3 agents)');
    pushLog('ok', 'All 3 checkpoint gates committed to simulated .graveyard-state snapshot');
    pushToast('info', 'Loaded interactive preview snapshot');
  };

  const handleExitDemo = () => {
    setDemoMode(false);
    setState({
      runId: null,
      repoPath,
      status: 'idle',
      currentStepIndex: 0,
      completedAgents: [],
      findings: [],
      lastUpdated: null,
    });
    pushLog('info', 'Returned to live backend polling mode (:3001)');
    pollStatus();
  };

  const handleRunAudit = async () => {
    setBusyAction('run');
    if (demoMode) {
      setState((prev) => ({
        ...prev,
        runId: `run-${Date.now().toString(16)}`,
        repoPath,
        status: 'running',
        currentStepIndex: 0,
        completedAgents: [],
        findings: [],
        lastUpdated: new Date().toISOString(),
      }));
      pushLog('info', `[PREVIEW] Dispatching Scout -> Auditor -> Planner on "${repoPath}"`);
      window.setTimeout(() => {
        setState((prev) =>
          prev.status === 'running'
            ? { ...prev, currentStepIndex: 1, completedAgents: ['scout'], findings: DEMO_FINDINGS.slice(0, 3), lastUpdated: new Date().toISOString() }
            : prev
        );
        pushLog('ok', 'Stage 01 Scout fsync complete -> .graveyard-state/run-checkpoint.json');
      }, 900);
      window.setTimeout(() => {
        setState((prev) =>
          prev.status === 'running'
            ? { ...prev, currentStepIndex: 2, completedAgents: ['scout', 'auditor'], findings: DEMO_FINDINGS.slice(0, 5), lastUpdated: new Date().toISOString() }
            : prev
        );
        pushLog('ok', 'Stage 02 Security Auditor fsync complete -> .graveyard-state/run-checkpoint.json');
      }, 1900);
      window.setTimeout(() => {
        setState((prev) =>
          prev.status === 'running'
            ? { ...prev, status: 'completed', currentStepIndex: 3, completedAgents: ['scout', 'auditor', 'planner'], findings: DEMO_FINDINGS, lastUpdated: new Date().toISOString() }
            : prev
        );
        pushLog('ok', 'Audit run completed with 6 findings queued behind approval gates');
        pushToast('ok', 'Audit complete — 6 findings discovered');
        setBusyAction(null);
      }, 2800);
      return;
    }

    pushLog('info', `POST /api/audit/start -> target="${repoPath}"`);
    try {
      const res = await apiFetch('/api/audit/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoPath }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      pushLog('ok', 'Multi-agent audit crew launched; disk checkpointing active');
      pushToast('ok', 'Audit crew launched');
      await pollStatus();
    } catch (err) {
      pushLog('err', `Failed to start audit on :3001 — ${String(err)}`);
      pushToast('err', 'Backend unreachable on :3001 (use Preview to test UI)');
    } finally {
      setBusyAction(null);
    }
  };

  const handleInjectFault = async () => {
    setBusyAction('crash');
    if (demoMode) {
      const freezeIdx = Math.min(1, Math.max(0, state.currentStepIndex === 3 ? 1 : state.currentStepIndex));
      setState((prev) => ({
        ...prev,
        status: 'crashed',
        currentStepIndex: freezeIdx,
        completedAgents: STAGES.slice(0, freezeIdx).map((s) => s.id),
        findings: DEMO_FINDINGS.slice(0, 3),
        lastUpdated: new Date().toISOString(),
      }));
      pushLog('warn', `SIGKILL injected during ${STAGES[freezeIdx].code} (${STAGES[freezeIdx].shortTitle})`);
      pushLog('err', 'Worker exited abruptly. Disk state locked safely for durable recovery.');
      pushToast('warn', 'Fault injected — checkpoint ready to resume');
      setBusyAction(null);
      return;
    }

    pushLog('warn', 'POST /api/audit/crash -> injecting worker termination fault...');
    try {
      const res = await apiFetch('/api/audit/crash', { method: 'POST' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      pushLog('err', 'Process halted. Prior step preserved in .graveyard-state/run-checkpoint.json');
      pushToast('warn', 'Fault injected — ready to resume');
      await pollStatus();
    } catch (err) {
      pushLog('err', `Fault injection error: ${String(err)}`);
      pushToast('err', 'Crash endpoint error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleResume = async () => {
    setBusyAction('resume');
    if (demoMode) {
      setState((prev) => ({ ...prev, status: 'resuming', lastUpdated: new Date().toISOString() }));
      pushLog('info', 'Hydrating snapshot from .graveyard-state/run-checkpoint.json...');
      window.setTimeout(() => {
        setState((prev) => ({
          ...prev,
          status: 'completed',
          currentStepIndex: 3,
          completedAgents: ['scout', 'auditor', 'planner'],
          findings: DEMO_FINDINGS,
          lastUpdated: new Date().toISOString(),
        }));
        pushLog('ok', 'Durable recovery succeeded without re-running completed stages');
        pushToast('ok', 'Resumed from disk checkpoint & completed');
        setBusyAction(null);
      }, 1200);
      return;
    }

    pushLog('info', 'POST /api/audit/resume -> loading .graveyard-state/run-checkpoint.json');
    try {
      const res = await apiFetch('/api/audit/resume', { method: 'POST' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      pushLog('ok', 'Checkpoint rehydrated. Resuming pipeline from last saved gate.');
      pushToast('ok', 'Resumed from disk checkpoint');
      await pollStatus();
    } catch (err) {
      pushLog('err', `Resume failed: ${String(err)}`);
      pushToast('err', 'Resume endpoint error');
    } finally {
      setBusyAction(null);
    }
  };

  const copyText = (key: string, text: string, label = 'Copied to clipboard') => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopiedKey(key);
    pushToast('ok', label);
    window.setTimeout(() => setCopiedKey(null), 1500);
  };

  const exportReport = (format: 'md' | 'json') => {
    const filename = `graveyard-commit-report.${format}`;
    let content = '';
    if (format === 'json') {
      content = JSON.stringify({ ...state, resolutions, exportedAt: new Date().toISOString() }, null, 2);
    } else {
      content = [
        `# Graveyard Commit — Repository Audit Report`,
        `- Run ID: ${state.runId ?? 'none'}`,
        `- Target Repo: ${state.repoPath}`,
        `- Health Score: ${healthScore}/100 (Grade ${grade})`,
        `- Status: ${state.status.toUpperCase()}`,
        `- Findings: ${state.findings.length}`,
        ``,
        `## Findings`,
        ...state.findings.map(
          (f) => `### [${f.severity.toUpperCase()}] ${f.title}\n- File: \`${f.filePath}\`\n- Fix: \`${f.fixCommand}\`\n- Decision: ${(resolutions[f.id] ?? 'open').toUpperCase()}\n`
        ),
      ].join('\n');
    }
    const blob = new Blob([content], { type: format === 'json' ? 'application/json' : 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    pushLog('ok', `Exported artifact: ${filename}`);
    pushToast('ok', `Downloaded ${filename}`);
  };

  const approveAllVisible = () => {
    const next = { ...resolutions };
    for (const f of filteredFindings) next[f.id] = 'approved';
    setResolutions(next);
    pushLog('ok', `Batch approved ${filteredFindings.length} remediation gates`);
    pushToast('ok', `Approved ${filteredFindings.length} findings`);
  };

  /* -------------------- DERIVED TELEMETRY -------------------- */

  const counts = useMemo(() => {
    const c = { critical: 0, high: 0, medium: 0, low: 0 };
    for (const f of state.findings) c[f.severity]++;
    return c;
  }, [state.findings]);

  const approvedCount = useMemo(
    () => Object.values(resolutions).filter((v) => v === 'approved').length,
    [resolutions]
  );

  const healthScore = useMemo(() => {
    const penalty = counts.critical * 18 + counts.high * 10 + counts.medium * 4 + counts.low * 1.5;
    return Math.round(Math.max(10, Math.min(100, 100 - penalty)));
  }, [counts]);

  const grade = healthScore >= 90 ? 'A+' : healthScore >= 80 ? 'A' : healthScore >= 68 ? 'B' : healthScore >= 52 ? 'C' : 'D';
  const gradeStyle: CSSProperties =
    healthScore >= 80
      ? { background: 'rgba(16,185,129,0.16)', color: '#6ee7b7', border: '1px solid rgba(16,185,129,0.35)' }
      : healthScore >= 55
      ? { background: 'rgba(245,158,11,0.16)', color: '#fcd34d', border: '1px solid rgba(245,158,11,0.38)' }
      : { background: 'rgba(244,63,94,0.16)', color: '#fda4af', border: '1px solid rgba(244,63,94,0.4)' };

  const filteredFindings = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.findings.filter((f) => {
      if (severityFilter !== 'all' && f.severity !== severityFilter) return false;
      if (!q) return true;
      return (
        f.title.toLowerCase().includes(q) ||
        f.filePath.toLowerCase().includes(q) ||
        f.category.toLowerCase().includes(q) ||
        f.id.toLowerCase().includes(q)
      );
    });
  }, [state.findings, severityFilter, search]);

  const getStageStatus = (idx: number): StageStatus => {
    if (state.status === 'crashed' && idx === state.currentStepIndex) return 'crashed';
    if (state.status === 'completed' || idx < state.currentStepIndex) return 'completed';
    if ((state.status === 'running' || state.status === 'resuming') && idx === state.currentStepIndex) return 'running';
    return 'idle';
  };

  const sparkPoints = useMemo(() => {
    if (state.findings.length === 0) return [1, 1, 1, 1, 1, 1];
    return [
      1,
      Math.max(1, counts.low + 1),
      Math.max(1, counts.medium + counts.low),
      Math.max(2, counts.high + counts.medium),
      Math.max(2, counts.critical + counts.high + counts.medium),
      state.findings.length,
    ];
  }, [state.findings.length, counts]);

  const dotClass =
    state.status === 'crashed'
      ? 'rose'
      : state.status === 'running' || state.status === 'resuming'
      ? 'cyan'
      : backendOnline || demoMode
      ? ''
      : 'amber';

  const commandActions = [
    { label: 'Run Autonomous Audit', shortcut: 'RUN', action: handleRunAudit },
    { label: 'Inject Fault (Simulate SIGKILL)', shortcut: 'CRASH', action: handleInjectFault },
    { label: 'Resume From Disk Checkpoint', shortcut: 'RESUME', action: handleResume },
    { label: 'Load Interactive Preview Snapshot', shortcut: 'DEMO', action: handleLoadSampleRun },
    { label: 'Go to Command Center Overview', shortcut: 'NAV', action: () => setNav('overview') },
    { label: 'Go to Pipeline DAG & Waterfall', shortcut: 'NAV', action: () => setNav('pipeline') },
    { label: 'Go to Findings Explorer', shortcut: 'NAV', action: () => setNav('findings') },
    { label: 'Go to Checkpoint Vault (JSON)', shortcut: 'NAV', action: () => setNav('checkpoint') },
    { label: 'Export Markdown Audit Report (.md)', shortcut: 'EXPORT', action: () => exportReport('md') },
    { label: 'Export JSON Snapshot (.json)', shortcut: 'EXPORT', action: () => exportReport('json') },
  ].filter((c) => c.label.toLowerCase().includes(paletteQuery.trim().toLowerCase()));

  /* -------------------- RENDER HELPERS -------------------- */

  const renderFindingsTable = (tall = false) => {
    const total = Math.max(1, state.findings.length);
    return (
      <>
        {state.findings.length > 0 && (
          <div className="gc-risk-strip">
            <div className="gc-risk-bar">
              {(['critical', 'high', 'medium', 'low'] as Severity[]).map((sev) => {
                const count = counts[sev];
                if (!count) return null;
                const bg =
                  sev === 'critical' ? '#f43f5e' : sev === 'high' ? '#f59e0b' : sev === 'medium' ? '#6366f1' : '#64748b';
                return (
                  <div
                    key={sev}
                    className="gc-risk-seg"
                    style={{ width: `${(count / total) * 100}%`, background: bg }}
                    title={`${sev}: ${count}`}
                    onClick={() => setSeverityFilter(sev === severityFilter ? 'all' : sev)}
                  />
                );
              })}
            </div>
            <div className="gc-risk-legend">
              {(['critical', 'high', 'medium', 'low'] as Severity[]).map((sev) => {
                const color =
                  sev === 'critical' ? '#fb7185' : sev === 'high' ? '#fbbf24' : sev === 'medium' ? '#818cf8' : '#94a3b8';
                return (
                  <button
                    key={sev}
                    className="gc-legend-chip"
                    onClick={() => setSeverityFilter(sev === severityFilter ? 'all' : sev)}
                  >
                    <span className="gc-legend-dot" style={{ background: color }} />
                    {sev.slice(0, 4).toUpperCase()} {counts[sev]}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="gc-toolbar">
          <div className="gc-search-wrap">
            <span className="gc-search-icon">
              <Icon name="search" size={13} />
            </span>
            <input
              className="gc-search-input"
              placeholder="Search file, rule, ID, or issue..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="gc-filter-group">
            {(['all', 'critical', 'high', 'medium', 'low'] as const).map((sev) => (
              <button
                key={sev}
                className={`gc-filter-btn ${severityFilter === sev ? 'active' : ''}`}
                onClick={() => setSeverityFilter(sev)}
              >
                {sev.toUpperCase()}
              </button>
            ))}
          </div>
          {tall && filteredFindings.length > 0 && (
            <button className="gc-btn gc-btn-ghost gc-btn-sm" onClick={approveAllVisible}>
              <Icon name="check" size={12} /> Approve Visible
            </button>
          )}
        </div>

        <div className={`gc-table-wrap ${tall ? 'tall' : ''}`}>
          {filteredFindings.length === 0 ? (
            <div className="gc-empty">
              <div className="gc-empty-icon">
                <Icon name="shield" size={19} />
              </div>
              <div className="gc-empty-title">
                {state.findings.length === 0 ? 'Awaiting Audit Execution' : 'No Findings Match Active Filter'}
              </div>
              <div className="gc-empty-desc">
                {state.findings.length === 0
                  ? 'Launch the 3-agent crew against your target repository, or load the interactive preview snapshot to inspect charts, drawers, and crash recovery.'
                  : 'Clear the search box or switch severity back to ALL.'}
              </div>
              {state.findings.length === 0 && (
                <div className="gc-empty-actions">
                  <button className="gc-btn gc-btn-emerald gc-btn-sm" onClick={handleRunAudit}>
                    <Icon name="play" size={11} /> Run Audit
                  </button>
                  <button className="gc-btn gc-btn-ghost gc-btn-sm" onClick={handleLoadSampleRun}>
                    <Icon name="activity" size={12} /> Load Preview Snapshot
                  </button>
                </div>
              )}
            </div>
          ) : (
            <table className="gc-table">
              <thead>
                <tr>
                  <th>Severity</th>
                  <th>Target File</th>
                  <th>Finding & Category</th>
                  <th>Gate Status</th>
                </tr>
              </thead>
              <tbody>
                {filteredFindings.map((f) => {
                  const res = resolutions[f.id] ?? 'open';
                  return (
                    <tr
                      key={f.id}
                      className={selectedFinding?.id === f.id ? 'selected' : ''}
                      onClick={() => setSelectedFinding(f)}
                    >
                      <td>
                        <span className={`gc-sev gc-sev-${f.severity}`}>
                          {f.severity}
                        </span>
                      </td>
                      <td>
                        <div className="gc-path" title={f.filePath}>
                          {f.filePath}
                          {f.line ? `:${f.line}` : ''}
                        </div>
                      </td>
                      <td>
                        <div className="gc-finding-title">{f.title}</div>
                        <div className="gc-finding-cat">
                          {f.id} · {f.category}
                        </div>
                      </td>
                      <td>
                        {res === 'approved' ? (
                          <span className="gc-status-tag gc-status-approved">APPROVED</span>
                        ) : res === 'dismissed' ? (
                          <span className="gc-status-tag gc-status-dismissed">DISMISSED</span>
                        ) : (
                          <span className="gc-status-tag gc-status-open">REVIEW →</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </>
    );
  };

  const renderPipelineDag = () => (
    <section className="gc-card">
      <div className="gc-card-header">
        <div className="gc-card-title">
          <Icon name="git" size={15} />
          Autonomous Durable Agent Pipeline
        </div>
        <div className="gc-card-sub">ATOMIC DISK CHECKPOINTING · PULL-THE-PLUG RECOVERY</div>
      </div>

      <div className="gc-dag-grid">
        {STAGES.map((stage, idx) => {
          const st = getStageStatus(idx);
          const nextFault = state.status === 'crashed' && idx === state.currentStepIndex;
          const stageCount = state.findings.filter((f) => f.agentId.toLowerCase().includes(stage.id)).length;
          return (
            <Fragment key={stage.id}>
              <button
                type="button"
                className={`gc-node ${st} ${selectedStage === idx ? 'selected' : ''}`}
                onClick={() => setSelectedStage(idx)}
              >
                <div>
                  <div className="gc-node-head">
                    <span className="gc-node-id">
                      <span className="gc-node-icon">
                        <Icon name={idx === 0 ? 'code' : idx === 1 ? 'shield' : 'lock'} size={13} />
                      </span>
                      {stage.code}
                    </span>
                    <span className={`gc-pill gc-pill-${st}`}>{st}</span>
                  </div>
                  <div className="gc-node-name">{stage.title}</div>
                  <div className="gc-node-desc">{stage.description}</div>
                </div>
                <div className="gc-node-foot">
                  <span>
                    {stage.baseMs}ms · {stageCount} items
                  </span>
                  <span className="gc-node-sync">
                    <Icon name={st === 'crashed' ? 'alert' : 'check'} size={11} />
                    {st === 'completed' ? 'fsync saved' : st === 'crashed' ? 'fault locked' : st === 'running' ? 'executing' : 'armed'}
                  </span>
                </div>
              </button>

              {idx < STAGES.length - 1 && (
                <div className="gc-connector">
                  {nextFault && <span className="gc-fault-tag">SIGKILL</span>}
                  <svg width="48" height="24" viewBox="0 0 48 24">
                    <line
                      x1="0"
                      y1="12"
                      x2="40"
                      y2="12"
                      stroke={nextFault ? '#f43f5e' : st === 'completed' ? '#10b981' : 'rgba(148,163,184,0.28)'}
                      strokeWidth="2"
                      className={st === 'running' ? 'gc-conn-line-animated' : ''}
                    />
                    <polygon
                      points="40,7 48,12 40,17"
                      fill={nextFault ? '#f43f5e' : st === 'completed' ? '#10b981' : 'rgba(148,163,184,0.28)'}
                    />
                  </svg>
                </div>
              )}
            </Fragment>
          );
        })}
      </div>
    </section>
  );

  return (
    <div className="gc-shell">
      {/* ======================= TOP COMMAND BAR ======================= */}
      <header className="gc-topbar">
        <div className="gc-brand">
          <div className="gc-logo-box">
            <Icon name="layers" size={16} />
          </div>
          <div className="gc-brand-stack">
            <span className="gc-brand-name">GRAVEYARD COMMIT</span>
            <span className="gc-brand-sep">//</span>
            <span className="gc-brand-tag">AUDIT CONSOLE</span>
            {demoMode && <span className="gc-demo-pill">PREVIEW</span>}
          </div>
        </div>

        <div className="gc-topbar-middle">
          <div className="gc-repo-field">
            <Icon name="folder" size={13} />
            <span className="gc-repo-prefix">repo:</span>
            <input
              className="gc-repo-input"
              value={repoPath}
              onChange={(e) => setRepoPath(e.target.value)}
              placeholder="Target repository path (e.g. .)"
            />
          </div>
          <button className="gc-cmd-trigger" onClick={() => setPaletteOpen(true)} title="Open Command Palette">
            <Icon name="search" size={12} />
            <span className="gc-kbd">Ctrl K</span>
          </button>
        </div>

        <div className="gc-actions">
          <button className="gc-btn gc-btn-emerald" disabled={busyAction !== null} onClick={handleRunAudit}>
            <Icon name="play" size={11} /> Run Audit
          </button>
          <button className="gc-btn gc-btn-danger" disabled={busyAction !== null} onClick={handleInjectFault}>
            <Icon name="zap" size={12} /> Inject Fault
          </button>
          <button className="gc-btn gc-btn-amber" disabled={busyAction !== null} onClick={handleResume}>
            <Icon name="refresh" size={12} /> Resume
          </button>
          <button className="gc-btn gc-btn-ghost" onClick={() => exportReport('md')} title="Download Markdown Report">
            <Icon name="download" size={12} /> Export
          </button>
        </div>
      </header>

      {/* ======================= LEFT NAVIGATION RAIL ======================= */}
      <aside className="gc-sidebar">
        <div>
          <div className="gc-nav-group-label">Control Plane</div>

          <button className={`gc-nav-item ${nav === 'overview' ? 'active' : ''}`} onClick={() => setNav('overview')}>
            <span className="gc-nav-left">
              <Icon name="grid" size={15} /> Overview
            </span>
            <span className="gc-nav-badge">{healthScore}</span>
          </button>

          <button className={`gc-nav-item ${nav === 'pipeline' ? 'active' : ''}`} onClick={() => setNav('pipeline')}>
            <span className="gc-nav-left">
              <Icon name="git" size={15} /> Pipeline DAG
            </span>
            <span className="gc-nav-badge ok">3</span>
          </button>

          <button className={`gc-nav-item ${nav === 'findings' ? 'active' : ''}`} onClick={() => setNav('findings')}>
            <span className="gc-nav-left">
              <Icon name="shield" size={15} /> Findings
            </span>
            <span className={`gc-nav-badge ${counts.critical + counts.high > 0 ? 'danger' : ''}`}>
              {state.findings.length}
            </span>
          </button>

          <button className={`gc-nav-item ${nav === 'checkpoint' ? 'active' : ''}`} onClick={() => setNav('checkpoint')}>
            <span className="gc-nav-left">
              <Icon name="db" size={15} /> Checkpoint Vault
            </span>
            <span className="gc-nav-badge">JSON</span>
          </button>

          <div className="gc-nav-group-label" style={{ marginTop: 14 }}>Runtime</div>

          <button className={`gc-nav-item ${nav === 'system' ? 'active' : ''}`} onClick={() => setNav('system')}>
            <span className="gc-nav-left">
              <Icon name="cpu" size={15} /> System & API
            </span>
            <span className={`gc-nav-badge ${backendOnline ? 'ok' : ''}`}>
              {backendOnline ? `${latencyMs ?? 0}ms` : 'WAIT'}
            </span>
          </button>
        </div>

        <div className="gc-sidebar-footer">
          {demoMode ? (
            <button className="gc-btn gc-btn-ghost gc-btn-sm" style={{ width: '100%' }} onClick={handleExitDemo}>
              Switch Back to Live API
            </button>
          ) : (
            <button className="gc-btn gc-btn-ghost gc-btn-sm" style={{ width: '100%' }} onClick={handleLoadSampleRun}>
              <Icon name="activity" size={11} /> Preview Sample Run
            </button>
          )}

          <div className="gc-telemetry-box">
            <div className="gc-status-line">
              <span className="gc-status-identity">
                <span className="gc-dot-wrap">
                  <span className={`gc-dot ${dotClass}`} />
                  {(state.status === 'running' || backendOnline) && <span className={`gc-dot-pulse ${dotClass}`} />}
                </span>
                {state.status.toUpperCase()}
              </span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 9.5, color: 'var(--text-muted)' }}>
                {demoMode ? 'SIM' : backendOnline ? 'LIVE' : 'RETRY'}
              </span>
            </div>
            <div className="gc-meta-row">
              <span className="k">Engine</span>
              <span className="v">Node ESM :3001</span>
            </div>
            <div className="gc-meta-row">
              <span className="k">Store</span>
              <span className="v ok">.graveyard-state</span>
            </div>
            <div className="gc-meta-row">
              <span className="k">Run ID</span>
              <span className="v">{state.runId ? state.runId.slice(0, 10) : 'none'}</span>
            </div>
            <div className="gc-meta-row">
              <span className="k">Approved</span>
              <span className="v">{approvedCount} / {state.findings.length}</span>
            </div>
          </div>
        </div>
      </aside>

      {/* ======================= MAIN WORKSPACE ======================= */}
      <main className="gc-main">
        {/* Always-visible KPI Strip */}
        <section className="gc-kpi-grid gc-fade">
          <div className="gc-kpi">
            <div className="gc-kpi-glow" style={{ background: healthScore >= 80 ? '#10b981' : '#f43f5e' }} />
            <div>
              <div className="gc-kpi-label">Repository Health Score</div>
              <div className="gc-kpi-num-row">
                <span className="gc-kpi-num">{healthScore}</span>
                <span className="gc-kpi-denom">/ 100</span>
                <span className="gc-grade-pill" style={gradeStyle}>GRADE {grade}</span>
              </div>
              <div className="gc-kpi-foot">Weighted across 3 audit stages</div>
            </div>
            <HealthGauge score={healthScore} />
          </div>

          <div className="gc-kpi">
            <div className="gc-kpi-glow" style={{ background: '#6366f1' }} />
            <div>
              <div className="gc-kpi-label">Total Findings</div>
              <div className="gc-kpi-num-row">
                <span className="gc-kpi-num">{state.findings.length}</span>
                <span className="gc-kpi-denom">issues</span>
              </div>
              <div className="gc-kpi-foot">
                {counts.medium} medium · {counts.low} low
              </div>
            </div>
            <MiniSparkline points={sparkPoints} color="#818cf8" />
          </div>

          <div className="gc-kpi">
            <div className="gc-kpi-glow" style={{ background: counts.critical + counts.high > 0 ? '#f43f5e' : '#10b981' }} />
            <div>
              <div className="gc-kpi-label">Critical / High Risk</div>
              <div className="gc-kpi-num-row">
                <span
                  className="gc-kpi-num"
                  style={{ color: counts.critical + counts.high > 0 ? 'var(--rose-bright)' : 'var(--emerald-bright)' }}
                >
                  {counts.critical + counts.high}
                </span>
                <span className="gc-kpi-denom">flagged</span>
              </div>
              <div className="gc-kpi-foot">
                {counts.critical} critical · {counts.high} high
              </div>
            </div>
            <MiniSparkline
              points={[0, Math.max(0, counts.high - 1), counts.high, counts.high + counts.critical]}
              color={counts.critical + counts.high > 0 ? '#fb7185' : '#34d399'}
            />
          </div>

          <div className="gc-kpi">
            <div className="gc-kpi-glow" style={{ background: '#06b6d4' }} />
            <div style={{ width: '100%' }}>
              <div className="gc-kpi-label">Checkpoint Integrity</div>
              <div className="gc-kpi-num-row">
                <span className="gc-kpi-num" style={{ fontSize: 21, fontFamily: 'var(--font-mono)' }}>
                  STEP {state.currentStepIndex}/3
                </span>
              </div>
              <div className="gc-step-segments">
                {[0, 1, 2].map((i) => {
                  const st = getStageStatus(i);
                  return (
                    <div
                      key={i}
                      className={`gc-step-seg ${st === 'completed' ? 'done' : st === 'running' ? 'active' : st === 'crashed' ? 'crashed' : ''}`}
                    />
                  );
                })}
              </div>
              <div className="gc-kpi-foot" style={{ fontFamily: 'var(--font-mono)', fontSize: 10 }}>
                {state.lastUpdated ? `fsync ${safeTimeLabel(state.lastUpdated)}` : 'Disk anchor ready'}
              </div>
            </div>
          </div>
        </section>

        {/* ---------------- VIEW: OVERVIEW ---------------- */}
        {nav === 'overview' && (
          <div className="gc-fade" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {renderPipelineDag()}

            <section className="gc-split">
              <div className="gc-card">
                <div className="gc-card-header">
                  <div className="gc-card-title">
                    <Icon name="shield" size={15} />
                    Repository Findings Queue
                  </div>
                  <div className="gc-card-sub">
                    {filteredFindings.length} SHOWN · CLICK ROW FOR REMEDIATION
                  </div>
                </div>
                {renderFindingsTable(false)}
              </div>

              <div className="gc-card" style={{ paddingTop: 14 }}>
                <div className="gc-tab-bar">
                  <button
                    className={`gc-tab ${consoleTab === 'stream' ? 'active' : ''}`}
                    onClick={() => setConsoleTab('stream')}
                  >
                    <Icon name="terminal" size={12} /> Event Stream
                  </button>
                  <button
                    className={`gc-tab ${consoleTab === 'json' ? 'active' : ''}`}
                    onClick={() => setConsoleTab('json')}
                  >
                    <Icon name="code" size={12} /> Checkpoint JSON
                  </button>
                  <button
                    className={`gc-tab ${consoleTab === 'recovery' ? 'active' : ''}`}
                    onClick={() => setConsoleTab('recovery')}
                  >
                    <Icon name="refresh" size={12} /> Recovery
                  </button>
                </div>

                {consoleTab === 'stream' && (
                  <div className="gc-console">
                    {logs.map((entry) => (
                      <div key={entry.id} className="gc-log-line">
                        <span className="gc-log-ts">{entry.time}</span>
                        <span className={`gc-log-tag ${entry.level}`}>{entry.level.toUpperCase()}</span>
                        <span className="gc-log-msg">{entry.message}</span>
                      </div>
                    ))}
                  </div>
                )}

                {consoleTab === 'json' && (
                  <div className="gc-console">
                    <JsonHighlighter data={state} />
                  </div>
                )}

                {consoleTab === 'recovery' && (
                  <div className="gc-console" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div className="gc-info-tile">
                      <div style={{ fontWeight: 600, color: '#f8fafc', marginBottom: 4 }}>Selected Stage: {STAGES[selectedStage].code}</div>
                      <div style={{ color: '#94a3b8', fontSize: 11 }}>{STAGES[selectedStage].title}</div>
                      <div style={{ color: '#6ee7b7', fontSize: 10.5, marginTop: 6 }}>Hash: {STAGES[selectedStage].hash}</div>
                    </div>
                    <div className="gc-info-tile">
                      <div style={{ color: '#cbd5e1', fontWeight: 600, marginBottom: 4 }}>Pull-the-Plug Contract</div>
                      <div style={{ color: '#94a3b8', fontSize: 11, lineHeight: 1.55 }}>
                        1. Worker executes stage and persists payload to disk.<br />
                        2. Fault injection halts execution mid-run without wiping state.<br />
                        3. Resume reloads exact saved index and completes remaining nodes.
                      </div>
                    </div>
                    <button className="gc-btn gc-btn-ghost gc-btn-sm" onClick={() => setNav('checkpoint')}>
                      Open Full Checkpoint Vault →
                    </button>
                  </div>
                )}
              </div>
            </section>
          </div>
        )}

        {/* ---------------- VIEW: PIPELINE DAG ---------------- */}
        {nav === 'pipeline' && (
          <div className="gc-fade" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {renderPipelineDag()}

            <section className="gc-card">
              <div className="gc-card-header">
                <div className="gc-card-title">
                  <Icon name="activity" size={15} />
                  Execution Timeline Waterfall
                </div>
                <div className="gc-card-sub">TOTAL BUDGET ~1,610ms · CHECKPOINT GATES MARKED</div>
              </div>
              <div className="gc-waterfall">
                {[
                  { label: '01 · Scout Scan', left: 0, width: 26, color: 'linear-gradient(90deg, #10b981, #34d399)', time: '420ms', text: 'fsync #1' },
                  { label: '02 · Security Auditor', left: 27, width: 41, color: 'linear-gradient(90deg, #06b6d4, #38bdf8)', time: '680ms', text: 'fsync #2' },
                  { label: '03 · Remediation Planner', left: 69, width: 30, color: 'linear-gradient(90deg, #6366f1, #818cf8)', time: '510ms', text: 'gate lock' },
                ].map((bar, i) => {
                  const st = getStageStatus(i);
                  const opacity = st === 'idle' ? 0.35 : 1;
                  return (
                    <div className="gc-wf-row" key={bar.label}>
                      <span className="gc-wf-label">{bar.label}</span>
                      <div className="gc-wf-track">
                        <div
                          className="gc-wf-bar"
                          style={{
                            left: `${bar.left}%`,
                            width: `${bar.width}%`,
                            background: st === 'crashed' ? '#f43f5e' : bar.color,
                            opacity,
                          }}
                        >
                          {st === 'crashed' ? 'SIGKILL HALT' : bar.text}
                        </div>
                      </div>
                      <span className="gc-wf-time">{bar.time}</span>
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="gc-grid-3">
              {STAGES.map((stage) => (
                <div className="gc-card" key={stage.id}>
                  <div className="gc-card-sub" style={{ marginBottom: 4 }}>{stage.code}</div>
                  <div style={{ fontSize: 13.5, fontWeight: 600, marginBottom: 6 }}>{stage.title}</div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-tertiary)', marginBottom: 10 }}>{stage.description}</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    {stage.capabilities.map((cap) => (
                      <div key={cap} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)' }}>
                        <span style={{ color: 'var(--emerald-bright)' }}><Icon name="check" size={11} /></span>
                        {cap}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </section>
          </div>
        )}

        {/* ---------------- VIEW: FINDINGS EXPLORER ---------------- */}
        {nav === 'findings' && (
          <section className="gc-card gc-fade">
            <div className="gc-card-header">
              <div className="gc-card-title">
                <Icon name="shield" size={15} />
                Full Findings Explorer
              </div>
              <div style={{ display: 'flex', gap: 7 }}>
                <button className="gc-btn gc-btn-ghost gc-btn-sm" onClick={() => exportReport('json')}>
                  <Icon name="download" size={11} /> Export JSON
                </button>
                <button className="gc-btn gc-btn-indigo gc-btn-sm" onClick={() => exportReport('md')}>
                  <Icon name="download" size={11} /> Export Report (.md)
                </button>
              </div>
            </div>
            {renderFindingsTable(true)}
          </section>
        )}

        {/* ---------------- VIEW: CHECKPOINT VAULT ---------------- */}
        {nav === 'checkpoint' && (
          <section className="gc-card gc-fade">
            <div className="gc-card-header">
              <div>
                <div className="gc-card-title">
                  <Icon name="db" size={15} />
                  Disk Checkpoint Vault
                </div>
                <div className="gc-card-sub" style={{ marginTop: 3 }}>
                  .graveyard-state/run-checkpoint.json · {JSON.stringify(state).length} bytes serialized
                </div>
              </div>
              <div style={{ display: 'flex', gap: 7 }}>
                <button
                  className="gc-btn gc-btn-ghost gc-btn-sm"
                  onClick={() => copyText('vault-json', JSON.stringify(state, null, 2), 'Checkpoint JSON copied')}
                >
                  <Icon name="copy" size={11} /> {copiedKey === 'vault-json' ? 'Copied' : 'Copy JSON'}
                </button>
                <button className="gc-btn gc-btn-indigo gc-btn-sm" onClick={() => exportReport('json')}>
                  <Icon name="download" size={11} /> Download Snapshot
                </button>
              </div>
            </div>

            <div className="gc-grid-3" style={{ marginBottom: 12 }}>
              <div className="gc-info-tile">
                <div className="gc-kpi-label">Run Identifier</div>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5, marginTop: 5, color: 'var(--sky)' }}>
                  {state.runId ?? 'none'}
                </div>
              </div>
              <div className="gc-info-tile">
                <div className="gc-kpi-label">Completed Stages</div>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5, marginTop: 5, color: 'var(--emerald-bright)' }}>
                  {state.completedAgents.length ? state.completedAgents.join(' -> ') : 'none yet'}
                </div>
              </div>
              <div className="gc-info-tile">
                <div className="gc-kpi-label">Last Disk Sync</div>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5, marginTop: 5, color: 'var(--text-primary)' }}>
                  {safeTimeLabel(state.lastUpdated)}
                </div>
              </div>
            </div>

            <div className="gc-console tall">
              <JsonHighlighter data={state} />
            </div>
          </section>
        )}

        {/* ---------------- VIEW: SYSTEM & API ---------------- */}
        {nav === 'system' && (
          <div className="gc-grid-2 gc-fade">
            <section className="gc-card">
              <div className="gc-card-header">
                <div className="gc-card-title">
                  <Icon name="cpu" size={15} /> Backend API Contract
                </div>
                <div className="gc-card-sub">{backendOnline ? `ONLINE · ${latencyMs ?? 0}ms RTT` : 'OFFLINE'}</div>
              </div>
              <div style={{ border: '1px solid var(--border-hairline)', borderRadius: 'var(--radius-sm)', overflow: 'hidden' }}>
                {[
                  { method: 'GET', path: '/api/audit/status', note: 'Poll active run & findings' },
                  { method: 'POST', path: '/api/audit/start', note: 'Launch 3-stage audit crew' },
                  { method: 'POST', path: '/api/audit/crash', note: 'Simulate abrupt worker crash' },
                  { method: 'POST', path: '/api/audit/resume', note: 'Resume from saved checkpoint' },
                ].map((ep) => (
                  <div key={ep.path} className="gc-endpoint-row">
                    <div>
                      <span className={`gc-method ${ep.method === 'GET' ? 'gc-method-get' : 'gc-method-post'}`}>
                        {ep.method}
                      </span>
                      <span style={{ color: 'var(--text-primary)' }}>{ep.path}</span>
                    </div>
                    <span style={{ color: 'var(--text-muted)', fontSize: 10.5 }}>{ep.note}</span>
                  </div>
                ))}
              </div>
            </section>

            <section className="gc-card">
              <div className="gc-card-header">
                <div className="gc-card-title">
                  <Icon name="check" size={15} /> Live Demo Sequence
                </div>
                <div className="gc-card-sub">RECOMMENDED 45-SEC RECORDING</div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 9, fontSize: 12, color: 'var(--text-secondary)' }}>
                {[
                  '1. Click Run Audit (or Preview Sample Run) to populate KPIs and pipeline nodes.',
                  '2. Click Inject Fault to visibly fracture the DAG pipeline with SIGKILL.',
                  '3. Switch to Checkpoint Vault to show persisted state JSON on disk.',
                  '4. Click Resume to recover cleanly from the exact saved step index.',
                  '5. Open a finding row to inspect patch diff, copy fix command, and Approve Fix Gate.',
                ].map((step) => (
                  <div key={step} className="gc-info-tile" style={{ padding: '9px 12px' }}>
                    {step}
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </main>

      {/* ======================= REMEDIATION DRAWER ======================= */}
      {selectedFinding && (
        <div className="gc-backdrop" onClick={() => setSelectedFinding(null)}>
          <aside className="gc-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="gc-drawer-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className={`gc-sev gc-sev-${selectedFinding.severity}`}>{selectedFinding.severity}</span>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)' }}>
                  {selectedFinding.id}
                </span>
              </div>
              <button className="gc-btn gc-btn-ghost gc-btn-sm" onClick={() => setSelectedFinding(null)}>
                <Icon name="x" size={13} /> Esc
              </button>
            </div>

            <div className="gc-drawer-body">
              <div>
                <h2 style={{ fontSize: 16.5, fontWeight: 700, lineHeight: 1.35, color: 'var(--text-primary)' }}>
                  {selectedFinding.title}
                </h2>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10 }}>
                  <span className="gc-path" style={{ maxWidth: 'none' }}>
                    {selectedFinding.filePath}
                    {selectedFinding.line ? `:${selectedFinding.line}` : ''}
                  </span>
                  <button
                    className="gc-btn gc-btn-ghost gc-btn-sm"
                    onClick={() => copyText('file-path', selectedFinding.filePath, 'File path copied')}
                  >
                    <Icon name="copy" size={11} />
                  </button>
                </div>
              </div>

              <div className="gc-grid-2">
                <div className="gc-info-tile">
                  <div className="gc-kpi-label">Category</div>
                  <div style={{ fontSize: 12, marginTop: 4, fontWeight: 500 }}>{selectedFinding.category}</div>
                </div>
                <div className="gc-info-tile">
                  <div className="gc-kpi-label">Source Agent</div>
                  <div style={{ fontSize: 12, marginTop: 4, fontFamily: 'var(--font-mono)', color: 'var(--sky)' }}>
                    {selectedFinding.agentId}
                  </div>
                </div>
              </div>

              <div>
                <div className="gc-kpi-label" style={{ marginBottom: 6 }}>Security & Hygiene Rationale</div>
                <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                  {selectedFinding.description}
                </p>
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <span className="gc-kpi-label">Remediation Command</span>
                  <button
                    className="gc-btn gc-btn-ghost gc-btn-sm"
                    onClick={() => copyText('fix-cmd', selectedFinding.fixCommand, 'Fix command copied')}
                  >
                    <Icon name="copy" size={11} /> {copiedKey === 'fix-cmd' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <div className="gc-code-block">$ {selectedFinding.fixCommand}</div>
              </div>

              <div>
                <div className="gc-kpi-label" style={{ marginBottom: 6 }}>Remediation Preview</div>
                <div className="gc-diff-box">
                  <span className="gc-diff-ctx">@@ {selectedFinding.filePath} @@</span>
                  <span className="gc-diff-del">- status: unverified ({selectedFinding.severity})</span>
                  <span className="gc-diff-add">+ status: gated remediation queued for approval</span>
                  <span className="gc-diff-add">+ checkpoint: .graveyard-state/run-checkpoint.json</span>
                </div>
              </div>
            </div>

            <div className="gc-drawer-foot">
              <button
                className="gc-btn gc-btn-ghost"
                onClick={() => {
                  setResolutions((prev) => ({ ...prev, [selectedFinding.id]: 'dismissed' }));
                  pushLog('warn', `Dismissed finding ${selectedFinding.id}`);
                  pushToast('info', `Dismissed ${selectedFinding.id}`);
                }}
              >
                Dismiss
              </button>
              <button
                className="gc-btn gc-btn-emerald"
                style={{ flex: 1 }}
                onClick={() => {
                  setResolutions((prev) => ({ ...prev, [selectedFinding.id]: 'approved' }));
                  pushLog('ok', `Approved remediation gate for ${selectedFinding.id}`);
                  pushToast('ok', `Approved fix gate: ${selectedFinding.id}`);
                }}
              >
                <Icon name="check" size={13} />
                {resolutions[selectedFinding.id] === 'approved' ? 'Approved Fix Gate' : 'Approve Fix Gate'}
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* ======================= COMMAND PALETTE (CTRL+K) ======================= */}
      {paletteOpen && (
        <div className="gc-modal-backdrop" onClick={() => setPaletteOpen(false)}>
          <div className="gc-modal" onClick={(e) => e.stopPropagation()}>
            <input
              autoFocus
              className="gc-modal-input"
              placeholder="Type a command or view name..."
              value={paletteQuery}
              onChange={(e) => setPaletteQuery(e.target.value)}
            />
            <div className="gc-modal-list">
              {commandActions.map((cmd) => (
                <button
                  key={cmd.label}
                  className="gc-modal-item"
                  onClick={() => {
                    cmd.action();
                    setPaletteOpen(false);
                    setPaletteQuery('');
                  }}
                >
                  <span>{cmd.label}</span>
                  <span className="gc-kbd">{cmd.shortcut}</span>
                </button>
              ))}
              {commandActions.length === 0 && (
                <div style={{ padding: 18, textAlign: 'center', color: 'var(--text-muted)', fontSize: 12 }}>
                  No matching commands
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ======================= TOAST NOTIFICATIONS ======================= */}
      <div className="gc-toast-stack">
        {toasts.map((t) => (
          <div key={t.id} className={`gc-toast ${t.level}`}>
            <Icon name={t.level === 'err' ? 'alert' : t.level === 'warn' ? 'zap' : 'check'} size={13} />
            <span>{t.message}</span>
          </div>
        ))}
      </div>
    </div>
  );
}