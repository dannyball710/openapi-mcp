import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { SpecSnapshot } from '../types.js';
import { sha256 } from '../utils/hash.js';

export class CacheStore {
  private readonly byUrl = new Map<string, SpecSnapshot>();
  private readonly byId = new Map<string, SpecSnapshot>();

  constructor(private readonly cacheDir: string) {}

  async getByUrl(canonicalUrl: string): Promise<SpecSnapshot | null> {
    const memoryHit = this.byUrl.get(canonicalUrl);
    if (memoryHit) {
      return memoryHit;
    }

    const filePath = this.getFilePath(canonicalUrl);

    try {
      const fileContents = await readFile(filePath, 'utf8');
      const snapshot = JSON.parse(fileContents) as SpecSnapshot;
      this.storeInMemory(snapshot);
      return snapshot;
    } catch {
      return null;
    }
  }

  async getBySpecId(specId: string): Promise<SpecSnapshot | null> {
    const memoryHit = this.byId.get(specId);
    if (memoryHit) {
      return memoryHit;
    }

    await mkdir(this.cacheDir, { recursive: true });
    const fileNames = await readdir(this.cacheDir).catch(() => [] as string[]);

    for (const fileName of fileNames) {
      const filePath = join(this.cacheDir, fileName);

      try {
        const fileContents = await readFile(filePath, 'utf8');
        const snapshot = JSON.parse(fileContents) as SpecSnapshot;
        this.storeInMemory(snapshot);
        if (snapshot.specId === specId) {
          return snapshot;
        }
      } catch {
        // Ignore malformed cache entries.
      }
    }

    return null;
  }

  async save(snapshot: SpecSnapshot): Promise<void> {
    await mkdir(this.cacheDir, { recursive: true });
    const filePath = this.getFilePath(snapshot.canonicalUrl);
    await writeFile(filePath, JSON.stringify(snapshot, null, 2), 'utf8');
    this.storeInMemory(snapshot);
  }

  async evict(input: { canonicalUrl?: string; specId?: string }): Promise<boolean> {
    if (input.canonicalUrl) {
      const filePath = this.getFilePath(input.canonicalUrl);
      this.byUrl.delete(input.canonicalUrl);

      for (const [specId, snapshot] of this.byId.entries()) {
        if (snapshot.canonicalUrl === input.canonicalUrl) {
          this.byId.delete(specId);
        }
      }

      await rm(filePath, { force: true });
      return true;
    }

    if (input.specId) {
      const snapshot = await this.getBySpecId(input.specId);
      if (!snapshot) {
        return false;
      }

      return this.evict({ canonicalUrl: snapshot.canonicalUrl });
    }

    return false;
  }

  private getFilePath(canonicalUrl: string): string {
    return join(this.cacheDir, `${sha256(canonicalUrl)}.json`);
  }

  private storeInMemory(snapshot: SpecSnapshot): void {
    this.byUrl.set(snapshot.canonicalUrl, snapshot);
    this.byId.set(snapshot.specId, snapshot);
  }
}