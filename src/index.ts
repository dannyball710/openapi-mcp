#!/usr/bin/env node

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import * as z from 'zod/v4';

import { appConfig } from './config.js';
import { CacheStore } from './services/cache-store.js';
import { HttpClient } from './services/http-client.js';
import { OpenApiLoader } from './services/openapi-loader.js';
import { expandNestedRefs, resolveRef } from './services/ref-resolver.js';
import { SearchService } from './services/search-service.js';
import type { OperationEntry, SpecSnapshot } from './types.js';
import { asArray, asObject, asString, safeStringify } from './utils/json.js';

const cacheStore = new CacheStore(appConfig.cacheDir);
const httpClient = new HttpClient(appConfig.httpTimeoutMs);
const loader = new OpenApiLoader(cacheStore, httpClient, appConfig.defaultCacheTtlMs, appConfig.allowPrivateHosts);
const searchService = new SearchService(appConfig.maxRegexLength);

type ToolPayload = Record<string, unknown>;

function withDefined<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => typeof item !== 'undefined')) as Partial<T>;
}

function makeTextResult(summary: string, data: ToolPayload): CallToolResult {
  return {
    content: [{ type: 'text' as const, text: `${summary}\n\n${safeStringify(data)}` }],
    structuredContent: data,
  };
}

async function getSnapshot(input: { specId?: string | undefined; url?: string | undefined; ttlSeconds?: number | undefined }): Promise<SpecSnapshot> {
  const lookup: { specId?: string; url?: string; ttlMs?: number } = {};

  if (input.specId) {
    lookup.specId = input.specId;
  }

  if (input.url) {
    lookup.url = input.url;
  }

  if (input.ttlSeconds) {
    lookup.ttlMs = input.ttlSeconds * 1000;
  }

  return loader.getSnapshot(lookup);
}

function buildSpecSummary(snapshot: SpecSnapshot) {
  return {
    specId: snapshot.specId,
    url: snapshot.canonicalUrl,
    title: snapshot.document.info?.title ?? 'Untitled OpenAPI document',
    version: snapshot.document.info?.version ?? 'unknown',
    description: snapshot.document.info?.description,
    totalOperations: snapshot.operations.length,
    totalPaths: snapshot.paths.length,
    validationWarnings: snapshot.validationWarnings.slice(0, 10),
    hasValidationWarnings: snapshot.validationWarnings.length > 0,
  };
}

function parseFindApiQuery(query: string): {
  normalizedQuery: string;
  mode: 'auto' | 'regex';
  regexFlags?: string | undefined;
} {
  const trimmedQuery = query.trim();
  const slashRegexMatch = /^\/(.+)\/([dgimsuvy]*)$/.exec(trimmedQuery);

  if (slashRegexMatch) {
    const pattern = slashRegexMatch[1] ?? '';
    const flags = slashRegexMatch[2] ?? 'i';
    try {
      new RegExp(pattern, flags);
    } catch (error) {
      throw new Error(`Invalid regex query: ${error instanceof Error ? error.message : 'unknown regex error'}`);
    }

    return {
      normalizedQuery: pattern,
      mode: 'regex',
      regexFlags: flags,
    };
  }

  const looksLikeRegex = /[\\^$.[\]()*+?{}|]/.test(trimmedQuery);
  if (looksLikeRegex) {
    try {
      new RegExp(trimmedQuery, 'i');
    } catch (error) {
      throw new Error(`Invalid regex query: ${error instanceof Error ? error.message : 'unknown regex error'}`);
    }

    return {
      normalizedQuery: trimmedQuery,
      mode: 'regex',
      regexFlags: 'i',
    };
  }

  return {
    normalizedQuery: trimmedQuery,
    mode: 'auto',
  };
}

function summarizeSchema(snapshot: SpecSnapshot, value: unknown, depth = 4): unknown {
  if (depth <= 0) {
    return '[Max depth reached]';
  }

  if (Array.isArray(value)) {
    return value.map((item) => summarizeSchema(snapshot, item, depth - 1));
  }

  if (typeof value !== 'object' || value === null) {
    return value;
  }

  const objectValue = asObject(value);
  const ref = asString(objectValue.$ref);
  if (ref) {
    return { ref };
  }

  const summary: Record<string, unknown> = {};
  const scalarKeys = [
    'type',
    'format',
    'title',
    'description',
    'default',
    'nullable',
    'deprecated',
    'minimum',
    'maximum',
    'minLength',
    'maxLength',
    'minItems',
    'maxItems',
  ] as const;

  for (const key of scalarKeys) {
    if (typeof objectValue[key] !== 'undefined') {
      summary[key] = objectValue[key];
    }
  }

  const required = asArray(objectValue.required);
  if (required.length > 0) {
    summary.required = required;
  }

  const enumValues = asArray(objectValue.enum);
  if (enumValues.length > 0) {
    summary.enum = enumValues;
  }

  const properties = asObject(objectValue.properties);
  if (Object.keys(properties).length > 0) {
    summary.properties = Object.fromEntries(
      Object.entries(properties).map(([propertyName, propertyValue]) => [propertyName, summarizeSchema(snapshot, propertyValue, depth - 1)]),
    );
  }

  if (typeof objectValue.items !== 'undefined') {
    summary.items = summarizeSchema(snapshot, objectValue.items, depth - 1);
  }

  for (const compositionKey of ['oneOf', 'anyOf', 'allOf'] as const) {
    const items = asArray(objectValue[compositionKey]);
    if (items.length > 0) {
      summary[compositionKey] = items.map((item) => summarizeSchema(snapshot, item, depth - 1));
    }
  }

  if (typeof objectValue.additionalProperties !== 'undefined') {
    summary.additionalProperties = typeof objectValue.additionalProperties === 'object'
      ? summarizeSchema(snapshot, objectValue.additionalProperties, depth - 1)
      : objectValue.additionalProperties;
  }

  return Object.keys(summary).length > 0 ? summary : objectValue;
}

function summarizeContent(snapshot: SpecSnapshot, value: unknown): Array<Record<string, unknown>> {
  return Object.entries(asObject(value)).map(([mediaType, mediaTypeValue]) => {
    const mediaObject = asObject(mediaTypeValue);
    return withDefined({
      mediaType,
      schema: summarizeSchema(snapshot, mediaObject.schema),
    });
  });
}

function summarizeParameter(snapshot: SpecSnapshot, value: unknown): Record<string, unknown> {
  const parameterObject = asObject(value);
  const ref = asString(parameterObject.$ref);

  if (ref) {
    return { ref };
  }

  return withDefined({
    name: asString(parameterObject.name),
    in: asString(parameterObject.in),
    required: parameterObject.required === true ? true : undefined,
    description: asString(parameterObject.description),
    schema: summarizeSchema(snapshot, parameterObject.schema),
    content: summarizeContent(snapshot, parameterObject.content),
  });
}

function summarizeRequestBody(snapshot: SpecSnapshot, value: unknown): Record<string, unknown> | undefined {
  if (typeof value === 'undefined') {
    return undefined;
  }

  const requestBodyObject = asObject(value);
  const ref = asString(requestBodyObject.$ref);

  if (ref) {
    return { ref };
  }

  return withDefined({
    description: asString(requestBodyObject.description),
    required: requestBodyObject.required === true ? true : undefined,
    content: summarizeContent(snapshot, requestBodyObject.content),
  });
}

function summarizeResponse(snapshot: SpecSnapshot, value: unknown): Record<string, unknown> {
  const responseObject = asObject(value);
  const ref = asString(responseObject.$ref);

  if (ref) {
    return { ref };
  }

  return withDefined({
    description: asString(responseObject.description),
    content: summarizeContent(snapshot, responseObject.content),
  });
}

function summarizeOperation(operation: OperationEntry): Record<string, unknown> {
  return withDefined({
    operationId: operation.operationId,
    method: operation.method,
    path: operation.path,
    summary: operation.summary,
    description: operation.description,
    tags: operation.tags.length > 0 ? operation.tags : undefined,
  });
}

function buildOperationDetails(snapshot: SpecSnapshot, operation: OperationEntry): ToolPayload {
  const responses = Object.entries(operation.responses).map(([statusCode, response]) => ({
    statusCode,
    ...summarizeResponse(snapshot, response),
  }));

  return {
    specId: snapshot.specId,
    api: summarizeOperation(operation),
    request: withDefined({
      parameters: operation.parameters.map((parameter) => summarizeParameter(snapshot, parameter)),
      requestBody: summarizeRequestBody(snapshot, operation.requestBody),
    }),
    responses,
  };
}

function buildRefDetails(snapshot: SpecSnapshot, refs: string[], childRefDepth: number): ToolPayload {
  const items = refs.map((ref) => {
    try {
      const resolved = resolveRef(snapshot.document, snapshot.canonicalUrl, ref);
      return {
        ref,
        ok: true,
        chain: resolved.chain,
        object: childRefDepth > 0
          ? expandNestedRefs(snapshot.document, snapshot.canonicalUrl, resolved.resolved, childRefDepth, new Set([ref]))
          : resolved.resolved,
      };
    } catch (error) {
      return {
        ref,
        ok: false,
        error: error instanceof Error ? error.message : 'Unknown ref resolution error.',
      };
    }
  });

  return {
    specId: snapshot.specId,
    items,
  };
}

function findOperation(
  snapshot: SpecSnapshot,
  input: { operationId?: string | undefined; method?: string | undefined; path?: string | undefined },
): OperationEntry | undefined {
  const method = input.method?.toUpperCase();

  return snapshot.operations.find((candidate) => {
    if (input.operationId) {
      return candidate.operationId === input.operationId;
    }

    return candidate.method === method && candidate.path === input.path;
  });
}

const server = new McpServer(
  {
    name: 'openapi-mcp',
    version: '1.0.0',
  },
  {
    capabilities: {
      logging: {},
    },
  },
);

server.registerTool(
  'openapi_load_spec',
  {
    title: 'Load OpenAPI Spec',
    description: 'Load or refresh one remote OpenAPI document so it can be searched and inspected. Use this first. The server accepts JSON or YAML, normalizes the document, records validation warnings, builds search indexes, and stores the result in cache.',
    inputSchema: z.object({
      url: z.url().describe('Remote OpenAPI document URL. Only http and https are allowed. The source can be JSON or YAML.'),
      forceRefresh: z.boolean().optional().describe('When true, ignore the current cached copy and fetch the source URL again before rebuilding the cached snapshot.'),
    }),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  async ({ url, forceRefresh }) => {
    const options: { forceRefresh?: boolean } = {};

    if (typeof forceRefresh === 'boolean') {
      options.forceRefresh = forceRefresh;
    }

    const snapshot = await loader.loadFromUrl(url, options);
    const summary = buildSpecSummary(snapshot);
    return makeTextResult(
      summary.hasValidationWarnings
        ? `Loaded ${summary.title} (${summary.version}) with ${summary.validationWarnings.length} validation warning(s).`
        : `Loaded ${summary.title} (${summary.version}).`,
      summary,
    );
  },
);

server.registerTool(
  'openapi_find_api',
  {
    title: 'Find API',
    description: 'Find the API operation you want to call. Search matches operation summary, description, tags, method, and path. Plain text uses automatic exact, contains, and fuzzy matching. Grep-style regex is also supported when you need pattern matching.',
    inputSchema: z.object({
      specId: z.string().optional().describe('Spec identifier returned by openapi_load_spec. Use this when the spec has already been loaded and you want to reuse the cached snapshot.'),
      url: z.url().optional().describe('OpenAPI document URL to load or resolve from cache when specId is not provided.'),
      query: z.string().min(1).optional().describe('Search text or regex. Plain text uses automatic exact, contains, and fuzzy matching, for example create user or invoice refund. Regex supports grep-style patterns such as login|signin|oauth, ^GET /orders, or /create.*order/i. Omit this field to list operations and only apply method or tag filters.'),
      method: z.string().optional().describe('Optional HTTP method filter applied after search, for example GET, POST, PUT, PATCH, or DELETE.'),
      tag: z.string().optional().describe('Optional OpenAPI tag filter applied after search, for example Orders or Auth.'),
      limit: z.number().int().positive().max(50).optional().describe('Maximum number of API candidates to return. Defaults to the server setting OPENAPI_MCP_MAX_SEARCH_RESULTS.'),
    }).refine((value) => Boolean(value.specId || value.url), 'Provide either specId or url.'),
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  async ({ specId, url, query, method, tag, limit }) => {
    const snapshot = await getSnapshot(withDefined({ specId, url }));
    const methodFilter = method?.toUpperCase();
    const maxItems = limit ?? appConfig.maxSearchResults;

    const matchedOperations = query
      ? (() => {
          const parsedQuery = parseFindApiQuery(query);
          return searchService.search(snapshot, {
            query: parsedQuery.normalizedQuery,
            mode: parsedQuery.mode,
            limit: maxItems * 3,
            scopes: ['operation'],
            regexFlags: parsedQuery.regexFlags,
          });
        })()
        .map((item) => snapshot.operations.find((operation) => operation.entityId === item.entityId))
        .filter((operation): operation is OperationEntry => Boolean(operation))
      : [...snapshot.operations].sort((left, right) => `${left.path}:${left.method}`.localeCompare(`${right.path}:${right.method}`));

    const items = matchedOperations
      .filter((operation) => (!methodFilter || operation.method === methodFilter))
      .filter((operation) => (!tag || operation.tags.includes(tag)))
      .slice(0, maxItems)
      .map((operation) => summarizeOperation(operation));

    return makeTextResult(`Found ${items.length} API candidates.`, {
      specId: snapshot.specId,
      items,
    });
  },
);

server.registerTool(
  'openapi_get_api_details',
  {
    title: 'Get API Details',
    description: 'Return one API operation with its request parameters, request body summary, and response summary. Referenced component objects stay as refs so the payload stays small. Use openapi_get_ref_details when you need the full content behind those refs.',
    inputSchema: z.object({
      specId: z.string().optional().describe('Spec identifier returned by openapi_load_spec. Use this when the spec is already cached.'),
      url: z.url().optional().describe('OpenAPI document URL to load or resolve from cache when specId is not provided.'),
      operationId: z.string().optional().describe('Exact OpenAPI operationId to load. This is the simplest way to select one API when operationId exists.'),
      method: z.string().optional().describe('HTTP method used with path when operationId is not provided, for example GET or POST.'),
      path: z.string().optional().describe('Exact OpenAPI path used with method when operationId is not provided, for example /orders/{orderId}.'),
    })
      .refine((value) => Boolean(value.specId || value.url), 'Provide either specId or url.')
      .refine((value) => Boolean(value.operationId || (value.method && value.path)), 'Provide operationId or method and path.'),
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  async ({ specId, url, operationId, method, path }) => {
    const snapshot = await getSnapshot(withDefined({ specId, url }));
    const operation = findOperation(snapshot, withDefined({ operationId, method, path }));

    if (!operation) {
      throw new Error('Operation not found. Check operationId or method/path input.');
    }

    const details = buildOperationDetails(snapshot, operation);
    return makeTextResult(`Loaded API details for ${operation.operationId ?? `${operation.method} ${operation.path}`}.`, details);
  },
);

server.registerTool(
  'openapi_get_ref_details',
  {
    title: 'Get Ref Details',
    description: 'Resolve one or more same-document OpenAPI refs such as #/components/schemas/Order and return their full object content. You can optionally expand nested child refs inline to reduce repeated tool calls.',
    inputSchema: z.object({
      specId: z.string().optional().describe('Spec identifier returned by openapi_load_spec. Use this when the spec is already cached.'),
      url: z.url().optional().describe('OpenAPI document URL to load or resolve from cache when specId is not provided.'),
      refs: z.array(z.string().min(1).describe('Same-document ref to resolve, for example #/components/schemas/Order or #/components/responses/OrderCreated.')).min(1).max(50),
      childRefDepth: z.number().int().min(0).max(5).optional().describe('How many nested child ref layers to expand inside each resolved object. 0 keeps nested refs as ref only. 1 expands direct child refs. Larger values expand deeper nested refs.'),
    }).refine((value) => Boolean(value.specId || value.url), 'Provide either specId or url.'),
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  async ({ specId, url, refs, childRefDepth }) => {
    const snapshot = await getSnapshot(withDefined({ specId, url }));
    const details = buildRefDetails(snapshot, refs, childRefDepth ?? 0);
    return makeTextResult(`Resolved ${refs.length} ref object(s) with child ref depth ${childRefDepth ?? 0}.`, details);
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);