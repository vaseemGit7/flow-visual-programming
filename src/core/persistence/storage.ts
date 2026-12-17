import { err, ok, type Graph, type Result } from '../types';
import { parseProject, serializeProject } from './project';

/** Minimal key-value interface; satisfied by window.localStorage and by memoryStorage(). */
export interface StorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key(index: number): string | null;
  readonly length: number;
}

export function memoryStorage(): StorageAdapter {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, String(v)),
    removeItem: (k) => void data.delete(k),
    key: (i) => [...data.keys()][i] ?? null,
    get length() {
      return data.size;
    },
  };
}

const PREFIX = 'flow.project:';

export interface SavedProjectInfo {
  readonly name: string;
  readonly savedAt: string | null;
}

/** Named project slots on top of a StorageAdapter. */
export class ProjectStore {
  constructor(
    private readonly storage: StorageAdapter,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  list(): SavedProjectInfo[] {
    const out: SavedProjectInfo[] = [];
    for (let i = 0; i < this.storage.length; i++) {
      const key = this.storage.key(i);
      if (!key?.startsWith(PREFIX)) continue;
      const parsed = parseProject(this.storage.getItem(key) ?? '');
      out.push({ name: key.slice(PREFIX.length), savedAt: parsed.ok ? (parsed.value.savedAt ?? null) : null });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  save(name: string, graph: Graph): Result<void> {
    const trimmed = name.trim();
    if (trimmed === '') return err('Project name must not be empty');
    try {
      this.storage.setItem(PREFIX + trimmed, serializeProject(graph, this.clock().toISOString()));
      return ok(undefined);
    } catch (e) {
      return err(`Could not save: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  load(name: string): Result<Graph, string[]> {
    const text = this.storage.getItem(PREFIX + name);
    if (text === null) return err([`No saved project named "${name}"`]);
    const parsed = parseProject(text);
    return parsed.ok ? ok(parsed.value.graph) : parsed;
  }

  remove(name: string): void {
    this.storage.removeItem(PREFIX + name);
  }
}
