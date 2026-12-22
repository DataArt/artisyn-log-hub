import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeSync } from 'node:fs';
import * as path from 'node:path';

/** A lock older than this is stale, whatever its pid says. */
const STALE_AFTER_MS = 60 * 60 * 1000;

export interface LockInfo {
  pid: number;
  startedAt: string;
}

export type LockState = { held: false } | { held: true; mine: boolean; info: LockInfo };

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return error instanceof Error && 'code' in error && error.code === 'EPERM';
  }
}

function parse(raw: string): LockInfo | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const entry = Object.fromEntries(Object.entries(value));
    const pid = entry.pid;
    const startedAt = entry.startedAt;
    if (typeof pid !== 'number' || !Number.isInteger(pid) || typeof startedAt !== 'string') return null;
    return { pid, startedAt };
  } catch {
    return null;
  }
}

function isStale(info: LockInfo | null): boolean {
  if (info === null) return true;
  const started = Date.parse(info.startedAt);
  if (Number.isNaN(started) || Date.now() - started >= STALE_AFTER_MS) return true;
  return !pidAlive(info.pid);
}

/**
 * The kit lock: `<globalStorageUri>/kit.lock` holding `{pid, startedAt}`. Every VS Code window
 * shares the global storage folder, so install and update run in one window at a time. The file
 * is created exclusively; a lock older than 60 min or whose pid is gone is stale and replaced.
 */
export class KitLock {
  private readonly file: string;

  constructor(storageDir: string) {
    this.file = path.join(storageDir, 'kit.lock');
  }

  /** The current holder; a stale lock counts as free. */
  state(): LockState {
    let raw: string;
    try {
      raw = readFileSync(this.file, 'utf8');
    } catch {
      return { held: false };
    }
    const info = parse(raw);
    if (info === null || isStale(info)) return { held: false };
    return { held: true, mine: info.pid === process.pid, info };
  }

  /** Takes the lock; `false` when another live window holds it. */
  tryAcquire(): boolean {
    mkdirSync(path.dirname(this.file), { recursive: true });
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const fd = openSync(this.file, 'wx');
        try {
          const info: LockInfo = { pid: process.pid, startedAt: new Date().toISOString() };
          writeSync(fd, JSON.stringify(info));
        } finally {
          closeSync(fd);
        }
        return true;
      } catch (error) {
        const exists = error instanceof Error && 'code' in error && error.code === 'EEXIST';
        if (!exists) throw error;
        if (this.state().held) return false;
        // Stale (or unreadable): replace it once.
        rmSync(this.file, { force: true });
      }
    }
    return false;
  }

  /** Releases the lock if this process holds it. */
  release(): void {
    const s = this.state();
    if (s.held && s.mine) rmSync(this.file, { force: true });
  }
}
