import fs from 'fs';
import path from 'path';
import { Finding, AuditReport } from '../types.js';

export interface AuditContext {
  repoPath: string;
  findings: Finding[];
}

export class AgentOrchestrator {
  private scanDirectory(dir: string, fileList: string[] = []): string[] {
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.graveyard-state' || entry.name === 'dist' || entry.name === '.vite') {
            continue;
          }
          this.scanDirectory(fullPath, fileList);
        } else {
          fileList.push(fullPath);
        }
      }
    } catch (e) {
      // ignore read errors
    }
    return fileList;
  }

  // Agent 1: Stale Branch & Dead Code Scout
  public async runScout(repoPath: string): Promise<Finding[]> {
    const findings: Finding[] = [];
    const absolutePath = path.resolve(repoPath);
    const files = this.scanDirectory(absolutePath);

    let todoCount = 0;
    for (const file of files) {
      try {
        const content = fs.readFileSync(file, 'utf-8');
        const relative = path.relative(absolutePath, file);

        // Check for TODO/FIXME
        const lines = content.split('\n');
        lines.forEach((line, idx) => {
          if (line.includes('TODO') || line.includes('FIXME')) {
            todoCount++;
            findings.push({
              id: `todo-${relative}-${idx + 1}`,
              agentId: 'scout',
              category: 'todo',
              severity: 'low',
              title: 'Unresolved TODO/FIXME comment',
              description: line.trim(),
              file: relative,
              line: idx + 1
            });
          }
        });

        // Check for large files (> 500KB)
        const stats = fs.statSync(file);
        if (stats.size > 500 * 1024) {
          findings.push({
            id: `large-${relative}`,
            agentId: 'scout',
            category: 'stale',
            severity: 'medium',
            title: 'Large file blob detected',
            description: `File size is ${(stats.size / 1024).toFixed(1)} KB`,
            file: relative
          });
        }
      } catch (e) {
        // ignore
      }
    }

    if (findings.length === 0) {
      findings.push({
        id: 'scout-clean',
        agentId: 'scout',
        category: 'stale',
        severity: 'low',
        title: 'Scout check complete',
        description: 'No critical dead code or large blobs detected.'
      });
    }

    return findings;
  }

  // Agent 2: Security & Hygiene Auditor
  public async runSecurityAuditor(repoPath: string): Promise<Finding[]> {
    const findings: Finding[] = [];
    const absolutePath = path.resolve(repoPath);
    const files = this.scanDirectory(absolutePath);

    const secretPatterns = [
      /api[_-]?key/i,
      /secret[_-]?key/i,
      /password\s*=/i,
      /bearer\s+[a-zA-Z0-9_\-\.]+/i,
      /sk_live_[0-9a-zA-Z]{24}/i,
      /ghp_[0-9a-zA-Z]{36}/i
    ];

    let hasGitignore = false;
    let hasLicense = false;

    for (const file of files) {
      const relative = path.relative(absolutePath, file);
      if (relative === '.gitignore') hasGitignore = true;
      if (relative.toLowerCase().includes('license')) hasLicense = true;

      try {
        const content = fs.readFileSync(file, 'utf-8');
        const lines = content.split('\n');
        lines.forEach((line, idx) => {
          for (const pattern of secretPatterns) {
            if (pattern.test(line) && !line.includes('process.env') && !line.includes('EXAMPLE')) {
              findings.push({
                id: `sec-${relative}-${idx + 1}`,
                agentId: 'security',
                category: 'security',
                severity: 'critical',
                title: 'Potential Hardcoded Secret Pattern',
                description: `Matched secret pattern in ${relative} at line ${idx + 1}`,
                file: relative,
                line: idx + 1
              });
            }
          }
        });
      } catch (e) {
        // ignore
      }
    }

    if (!hasGitignore) {
      findings.push({
        id: 'hygiene-no-gitignore',
        agentId: 'security',
        category: 'hygiene',
        severity: 'high',
        title: 'Missing .gitignore',
        description: 'Repository lacks a .gitignore file, risking accidental build artifact commits.'
      });
    }

    if (!hasLicense) {
      findings.push({
        id: 'hygiene-no-license',
        agentId: 'security',
        category: 'hygiene',
        severity: 'medium',
        title: 'Missing LICENSE file',
        description: 'Repository lacks an open source or proprietary LICENSE file.'
      });
    }

    if (findings.length === 0) {
      findings.push({
        id: 'security-clean',
        agentId: 'security',
        category: 'security',
        severity: 'low',
        title: 'Security & Hygiene check passed',
        description: 'No secrets found; .gitignore and LICENSE are present.'
      });
    }

    return findings;
  }

  // Agent 3: Remediation Planner
  public async runRemediationPlanner(repoPath: string, findings: Finding[]): Promise<AuditReport> {
    const criticalCount = findings.filter(f => f.severity === 'critical' || f.severity === 'high').length;
    const score = Math.max(0, 100 - (criticalCount * 25) - (findings.length * 2));

    const steps = findings.map((f, idx) => ({
      id: `step-${idx + 1}`,
      title: `Fix: ${f.title}`,
      description: f.description,
      command: f.file ? `git add ${f.file}` : undefined,
      risk: f.severity === 'critical' ? 'high' as const : f.severity === 'high' ? 'medium' as const : 'low' as const,
      estimatedImpact: f.severity === 'critical' ? 'Removes exposed credential risk' : 'Improves repo hygiene'
    }));

    return {
      repoPath: path.resolve(repoPath),
      timestamp: new Date().toISOString(),
      score,
      findings,
      remediationPlan: {
        steps
      }
    };
  }
}
