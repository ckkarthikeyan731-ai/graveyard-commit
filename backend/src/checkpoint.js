import fs from 'fs';
import path from 'path';

const STATE_DIR = path.resolve(process.cwd(), '.graveyard-state');
const STATE_FILE = path.join(STATE_DIR, 'run-checkpoint.json');

export class CheckpointStore {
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
