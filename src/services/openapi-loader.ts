import { sanitize, upgrade, validate } from '@scalar/openapi-parser';
import YAML from 'yaml';

import type { OpenApiDocument, SpecSnapshot } from '../types.js';
import { sha256 } from '../utils/hash.js';
import { asObject } from '../utils/json.js';
import { assertAllowedUrl } from '../utils/url.js';
import { buildIndexes } from './spec-indexer.js';
import type { CacheStore } from './cache-store.js';
import type { HttpClient } from './http-client.js';

function parseSourceDocument(rawContent: string): { document: OpenApiDocument; sourceFormat: 'json' | 'yaml' } {
  try {
    return {
      document: JSON.parse(rawContent) as OpenApiDocument,
      sourceFormat: 'json',
    };
  } catch {
    return {
      document: YAML.parse(rawContent) as OpenApiDocument,
      sourceFormat: 'yaml',
    };
  }
}

function normalizeDocument(document: OpenApiDocument): OpenApiDocument {
  const upgraded = document.swagger ? (upgrade(document).specification as OpenApiDocument) : document;
  return sanitize(upgraded as never) as OpenApiDocument;
}

async function collectValidationWarnings(rawContent: string): Promise<string[]> {
  const validationResult = await validate(rawContent);
  if (validationResult.valid) {
    return [];
  }

  return (validationResult.errors ?? []).map((error) => error.message);
}

export class OpenApiLoader {
  constructor(
    private readonly cacheStore: CacheStore,
    private readonly httpClient: HttpClient,
    private readonly defaultCacheTtlMs: number,
    private readonly allowPrivateHosts: boolean,
  ) {}

  async loadFromUrl(inputUrl: string, options?: { forceRefresh?: boolean; ttlMs?: number }): Promise<SpecSnapshot> {
    const canonicalUrl = assertAllowedUrl(inputUrl, this.allowPrivateHosts);
    const now = Date.now();
    const ttlMs = options?.ttlMs ?? this.defaultCacheTtlMs;
    const cached = await this.cacheStore.getByUrl(canonicalUrl);

    if (!options?.forceRefresh && cached && Date.parse(cached.expiresAt) > now) {
      return cached;
    }

    const fetchHeaders: { etag?: string | undefined; lastModified?: string | undefined } | undefined = cached
      ? {
          etag: cached.etag,
          lastModified: cached.lastModified,
        }
      : undefined;

    const fetchResult = await this.httpClient.fetchDocument(canonicalUrl, fetchHeaders);

    if (fetchResult.status === 304 && cached) {
      const refreshed: SpecSnapshot = {
        ...cached,
        expiresAt: new Date(now + ttlMs).toISOString(),
        etag: fetchResult.etag ?? cached.etag,
        lastModified: fetchResult.lastModified ?? cached.lastModified,
      };
      await this.cacheStore.save(refreshed);
      return refreshed;
    }

    if (!fetchResult.body) {
      throw new Error('Remote server returned no content for the OpenAPI document.');
    }

    const parsed = parseSourceDocument(fetchResult.body);
    const normalizedDocument = normalizeDocument(asObject(parsed.document) as OpenApiDocument);
    const validationWarnings = await collectValidationWarnings(fetchResult.body);
    const indexes = buildIndexes(normalizedDocument);
    const snapshot: SpecSnapshot = {
      specId: sha256(canonicalUrl),
      canonicalUrl,
      fetchedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttlMs).toISOString(),
      contentFingerprint: sha256(fetchResult.body),
      validationWarnings,
      etag: fetchResult.etag,
      lastModified: fetchResult.lastModified,
      sourceFormat: parsed.sourceFormat,
      rawContent: fetchResult.body,
      document: normalizedDocument,
      operations: indexes.operations,
      components: indexes.components,
      paths: indexes.paths,
      tags: indexes.tags,
      securitySchemes: indexes.securitySchemes,
      searchDocuments: indexes.searchDocuments,
    };

    await this.cacheStore.save(snapshot);
    return snapshot;
  }

  async getSnapshot(input: { specId?: string; url?: string; ttlMs?: number }): Promise<SpecSnapshot> {
    if (input.specId) {
      const cached = await this.cacheStore.getBySpecId(input.specId);
      if (!cached) {
        throw new Error(`Unknown specId: ${input.specId}`);
      }

      return cached;
    }

    if (input.url) {
      return this.loadFromUrl(input.url, typeof input.ttlMs === 'number' ? { ttlMs: input.ttlMs } : undefined);
    }

    throw new Error('Provide either specId or url.');
  }

  async evict(input: { specId?: string; url?: string }): Promise<boolean> {
    if (input.url) {
      const canonicalUrl = assertAllowedUrl(input.url, this.allowPrivateHosts);
      return this.cacheStore.evict({ canonicalUrl });
    }

    if (input.specId) {
      return this.cacheStore.evict({ specId: input.specId });
    }

    throw new Error('Provide either specId or url for cache eviction.');
  }
}