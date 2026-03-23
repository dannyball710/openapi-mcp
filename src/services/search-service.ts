import Fuse from 'fuse.js';

import type { SearchDocument, SearchMode, SearchResultItem, SearchScope, SpecSnapshot } from '../types.js';
import { normalizeText } from '../utils/json.js';

interface SearchParams {
  query: string;
  mode: SearchMode;
  limit: number;
  scopes?: SearchScope[] | undefined;
  regexFlags?: string | undefined;
  caseSensitive?: boolean | undefined;
}

export class SearchService {
  private readonly fuseBySpecId = new Map<string, Fuse<SearchDocument>>();

  constructor(private readonly maxRegexLength: number) {}

  search(snapshot: SpecSnapshot, params: SearchParams): SearchResultItem[] {
    const limit = Math.max(1, params.limit);
    const documents = this.filterScopes(snapshot.searchDocuments, params.scopes);

    switch (params.mode) {
      case 'exact':
        return this.runExact(documents, params.query, params.caseSensitive, limit);
      case 'contains':
        return this.runContains(documents, params.query, params.caseSensitive, limit);
      case 'regex':
        return this.runRegex(documents, params.query, params.regexFlags, limit);
      case 'fuzzy':
        return this.runFuzzy(snapshot, documents, params.query, limit);
      case 'auto':
      default:
        return this.runAuto(snapshot, documents, params, limit);
    }
  }

  private filterScopes(documents: SearchDocument[], scopes?: SearchScope[]): SearchDocument[] {
    if (!scopes || scopes.length === 0) {
      return documents;
    }

    const scopeSet = new Set(scopes);
    return documents.filter((document) => scopeSet.has(document.entityType));
  }

  private runExact(documents: SearchDocument[], query: string, caseSensitive = false, limit: number): SearchResultItem[] {
    const normalizedQuery = caseSensitive ? query : normalizeText(query);
    const matches = documents.filter((document) => {
      const candidates = [document.title, document.qualifiedName, ...document.tags];
      return candidates.some((candidate) => (caseSensitive ? candidate : normalizeText(candidate)) === normalizedQuery);
    });

    return matches.slice(0, limit).map((document) => this.toResult(document, 'exact', 1, ['title', 'qualifiedName']));
  }

  private runContains(documents: SearchDocument[], query: string, caseSensitive = false, limit: number): SearchResultItem[] {
    const normalizedQuery = caseSensitive ? query : normalizeText(query);
    const matches: SearchResultItem[] = [];

    for (const document of documents) {
      const fields: Array<[string, string]> = [
        ['title', document.title],
        ['qualifiedName', document.qualifiedName],
        ['summary', document.summary],
        ['content', document.content],
      ];
      const matchedFields = fields
        .filter(([, value]) => (caseSensitive ? value : normalizeText(value)).includes(normalizedQuery))
        .map(([field]) => field);

      if (matchedFields.length > 0) {
        matches.push(this.toResult(document, 'contains', 0.8, matchedFields));
      }

      if (matches.length >= limit) {
        break;
      }
    }

    return matches;
  }

  private runRegex(documents: SearchDocument[], pattern: string, flags = 'i', limit: number): SearchResultItem[] {
    if (pattern.length > this.maxRegexLength) {
      throw new Error(`Regex pattern is too long. Maximum length is ${this.maxRegexLength}.`);
    }

    const regex = new RegExp(pattern, flags);
    const results: SearchResultItem[] = [];

    for (const document of documents) {
      const fields: Array<[string, string]> = [
        ['title', document.title],
        ['qualifiedName', document.qualifiedName],
        ['summary', document.summary],
        ['content', document.content],
      ];
      const matchedFields = fields
        .filter(([, value]) => regex.test(value))
        .map(([field]) => field);

      if (matchedFields.length > 0) {
        results.push(this.toResult(document, 'regex', 0.75, matchedFields));
      }

      regex.lastIndex = 0;

      if (results.length >= limit) {
        break;
      }
    }

    return results;
  }

  private runFuzzy(snapshot: SpecSnapshot, documents: SearchDocument[], query: string, limit: number): SearchResultItem[] {
    const fuse = this.getFuse(snapshot);
    const documentIds = new Set(documents.map((document) => document.entityId));

    return fuse
      .search(query, { limit: limit * 2 })
      .filter((result) => documentIds.has(result.item.entityId))
      .slice(0, limit)
      .map((result) => this.toResult(
        result.item,
        'fuzzy',
        typeof result.score === 'number' ? 1 - result.score : 0.6,
        result.matches?.map((match) => match.key as string).filter(Boolean) ?? ['title'],
      ));
  }

  private runAuto(snapshot: SpecSnapshot, documents: SearchDocument[], params: SearchParams, limit: number): SearchResultItem[] {
    const combined: SearchResultItem[] = [];
    const seen = new Set<string>();
    const steps: Array<() => SearchResultItem[]> = [
      () => this.runExact(documents, params.query, params.caseSensitive, limit),
      () => this.runContains(documents, params.query, params.caseSensitive, limit),
      () => this.runFuzzy(snapshot, documents, params.query, limit),
    ];

    for (const step of steps) {
      for (const item of step()) {
        if (!seen.has(item.entityId)) {
          seen.add(item.entityId);
          combined.push(item);
        }

        if (combined.length >= limit) {
          return combined;
        }
      }
    }

    return combined;
  }

  private getFuse(snapshot: SpecSnapshot): Fuse<SearchDocument> {
    const existing = this.fuseBySpecId.get(snapshot.specId);
    if (existing) {
      return existing;
    }

    const fuse = new Fuse(snapshot.searchDocuments, {
      includeMatches: true,
      includeScore: true,
      shouldSort: true,
      ignoreLocation: true,
      threshold: 0.35,
      keys: [
        { name: 'title', weight: 0.35 },
        { name: 'qualifiedName', weight: 0.3 },
        { name: 'summary', weight: 0.15 },
        { name: 'tags', weight: 0.1 },
        { name: 'content', weight: 0.1 },
      ],
    });

    this.fuseBySpecId.set(snapshot.specId, fuse);
    return fuse;
  }

  private toResult(document: SearchDocument, mode: Exclude<SearchMode, 'auto'>, score: number, matchedFields: string[]): SearchResultItem {
    return {
      entityType: document.entityType,
      entityId: document.entityId,
      title: document.title,
      qualifiedName: document.qualifiedName,
      matchMode: mode,
      score,
      matchedFields,
      metadata: document.metadata,
    };
  }
}