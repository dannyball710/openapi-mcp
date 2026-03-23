export type HttpMethod = 'get' | 'put' | 'post' | 'delete' | 'options' | 'head' | 'patch' | 'trace';

export type ComponentKind =
  | 'schemas'
  | 'parameters'
  | 'responses'
  | 'requestBodies'
  | 'headers'
  | 'securitySchemes'
  | 'examples'
  | 'links'
  | 'callbacks';

export type SearchMode = 'auto' | 'exact' | 'contains' | 'regex' | 'fuzzy';

export type SearchScope = 'operation' | 'component' | 'path' | 'tag' | 'securityScheme';

export interface JsonObject {
  [key: string]: unknown;
}

export interface OpenApiDocument extends JsonObject {
  openapi?: string | undefined;
  swagger?: string | undefined;
  info?: {
    title?: string | undefined;
    version?: string | undefined;
    description?: string | undefined;
  } | undefined;
  servers?: Array<{
    url?: string | undefined;
    description?: string | undefined;
  }> | undefined;
  tags?: Array<{
    name?: string | undefined;
    description?: string | undefined;
  }> | undefined;
  paths?: Record<string, JsonObject> | undefined;
  components?: Partial<Record<ComponentKind, Record<string, unknown>>> | undefined;
}

export interface OperationEntry {
  entityType: 'operation';
  entityId: string;
  operationId?: string | undefined;
  method: Uppercase<HttpMethod>;
  path: string;
  summary?: string | undefined;
  description?: string | undefined;
  tags: string[];
  deprecated: boolean;
  parameters: unknown[];
  requestBody?: unknown;
  responses: Record<string, unknown>;
  security?: unknown;
  raw: JsonObject;
}

export interface ComponentEntry {
  entityType: 'component';
  entityId: string;
  kind: ComponentKind;
  name: string;
  title?: string | undefined;
  description?: string | undefined;
  raw: unknown;
}

export interface PathEntry {
  entityType: 'path';
  entityId: string;
  path: string;
  methods: string[];
  parameters: unknown[];
}

export interface TagEntry {
  entityType: 'tag';
  entityId: string;
  name: string;
  description?: string | undefined;
}

export interface SecuritySchemeEntry {
  entityType: 'securityScheme';
  entityId: string;
  name: string;
  schemeType?: string | undefined;
  description?: string | undefined;
  raw: unknown;
}

export interface SearchDocument {
  entityType: SearchScope;
  entityId: string;
  title: string;
  qualifiedName: string;
  summary: string;
  content: string;
  tags: string[];
  metadata: Record<string, unknown>;
}

export interface SpecSnapshot {
  specId: string;
  canonicalUrl: string;
  fetchedAt: string;
  expiresAt: string;
  contentFingerprint: string;
  validationWarnings: string[];
  etag?: string | undefined;
  lastModified?: string | undefined;
  sourceFormat: 'json' | 'yaml';
  rawContent: string;
  document: OpenApiDocument;
  operations: OperationEntry[];
  components: ComponentEntry[];
  paths: PathEntry[];
  tags: TagEntry[];
  securitySchemes: SecuritySchemeEntry[];
  searchDocuments: SearchDocument[];
}

export interface SearchResultItem {
  entityType: SearchScope;
  entityId: string;
  title: string;
  qualifiedName: string;
  matchMode: Exclude<SearchMode, 'auto'>;
  score: number;
  matchedFields: string[];
  metadata: Record<string, unknown>;
}