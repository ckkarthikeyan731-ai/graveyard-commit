import fs from 'fs';
import path from 'path';
import { CheckpointState } from '../types.js';

const STATE_DIR = path.resolve(process.cwd(), '.graveyard-state');
const STATE_FILE = path.join(STATE_DIR, 'run-checkpoint.json');

export class CheckpointStore {
  private ensureDir() {
    if (!fs.existsSync(STATE_DIR)) {
      fs.mkdirSync(STATE_DIR, { recursive: true });
    }
  }

  public save(state: CheckpointState): void {
    this.ensureDir();
    const payload = {
      ...state,
      lastUpdated: new Date().toISOString()
    };
    fs.writeFileSync(STATE_FILE, JSON.stringify(payload, null, 2), 'utf-8');
  }

  public load(): CheckpointState | null {
    if (!fs.existsSync(STATE_FILE)) {
      return null;
    }
    try {
      const content = fs.readFileSync(STATE_FILE, 'utf-8');
      return JSON.parse(content) as CheckpointState;
    } catch (err) {
      console.error('Failed to load checkpoint:', err);
      return null;
    }
  }

  public clear(): void {
    if (fs.existsSync(STATE_FILE)) {
      fs.unlinkSync(STATE_FILE);
    }
  }

  public exists(): boolean {
    return fs.existsSync(STATE_FILE);
  }
}
