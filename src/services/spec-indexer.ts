import type {
  ComponentEntry,
  ComponentKind,
  JsonObject,
  OpenApiDocument,
  OperationEntry,
  PathEntry,
  SearchDocument,
  SecuritySchemeEntry,
  TagEntry,
} from '../types.js';
import { asArray, asObject, asString, normalizeText, safeStringify } from '../utils/json.js';

const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'] as const;
const COMPONENT_KINDS: ComponentKind[] = [
  'schemas',
  'parameters',
  'responses',
  'requestBodies',
  'headers',
  'securitySchemes',
  'examples',
  'links',
  'callbacks',
];

function summarizeText(...values: Array<string | undefined>): string {
  return values.filter((value): value is string => Boolean(value)).join(' ').trim();
}

function makeSearchDocument(entry: {
  entityType: SearchDocument['entityType'];
  entityId: string;
  title: string;
  qualifiedName: string;
  summary?: string | undefined;
  content: string;
  tags?: string[] | undefined;
  metadata?: Record<string, unknown> | undefined;
}): SearchDocument {
  return {
    entityType: entry.entityType,
    entityId: entry.entityId,
    title: entry.title,
    qualifiedName: entry.qualifiedName,
    summary: entry.summary ?? '',
    content: normalizeText(entry.content),
    tags: entry.tags ?? [],
    metadata: entry.metadata ?? {},
  };
}

export function buildIndexes(document: OpenApiDocument): {
  operations: OperationEntry[];
  components: ComponentEntry[];
  paths: PathEntry[];
  tags: TagEntry[];
  securitySchemes: SecuritySchemeEntry[];
  searchDocuments: SearchDocument[];
} {
  const operations: OperationEntry[] = [];
  const components: ComponentEntry[] = [];
  const paths: PathEntry[] = [];
  const tags: TagEntry[] = [];
  const securitySchemes: SecuritySchemeEntry[] = [];
  const searchDocuments: SearchDocument[] = [];

  for (const tag of asArray(document.tags)) {
    const tagObject = asObject(tag);
    const name = asString(tagObject.name);
    if (!name) {
      continue;
    }

    const entry: TagEntry = {
      entityType: 'tag',
      entityId: `tag:${name}`,
      name,
      description: asString(tagObject.description),
    };
    tags.push(entry);
    searchDocuments.push(
      makeSearchDocument({
        entityType: 'tag',
        entityId: entry.entityId,
        title: name,
        qualifiedName: name,
        summary: entry.description,
        content: summarizeText(name, entry.description),
      }),
    );
  }

  for (const [path, pathItemUnknown] of Object.entries(document.paths ?? {})) {
    const pathItem = asObject(pathItemUnknown);
    const methods = HTTP_METHODS.filter((method) => asObject(pathItem[method]) && Object.keys(asObject(pathItem[method])).length > 0);
    const pathParameters = asArray(pathItem.parameters);

    const pathEntry: PathEntry = {
      entityType: 'path',
      entityId: `path:${path}`,
      path,
      methods: methods.map((method) => method.toUpperCase()),
      parameters: pathParameters,
    };
    paths.push(pathEntry);
    searchDocuments.push(
      makeSearchDocument({
        entityType: 'path',
        entityId: pathEntry.entityId,
        title: path,
        qualifiedName: path,
        content: `${path} ${methods.join(' ')}`,
        metadata: { path, methods: pathEntry.methods },
      }),
    );

    for (const method of methods) {
      const operation = asObject(pathItem[method]);
      const operationId = asString(operation.operationId);
      const summary = asString(operation.summary);
      const description = asString(operation.description);
      const tagValues = asArray(operation.tags)
        .map((tag) => asString(tag))
        .filter((tag): tag is string => Boolean(tag));
      const entityId = operationId ? `operation:${operationId}` : `operation:${method.toUpperCase()} ${path}`;
      const parameters = [...pathParameters, ...asArray(operation.parameters)];

      const entry: OperationEntry = {
        entityType: 'operation',
        entityId,
        operationId,
        method: method.toUpperCase() as OperationEntry['method'],
        path,
        summary,
        description,
        tags: tagValues,
        deprecated: operation.deprecated === true,
        parameters,
        requestBody: operation.requestBody,
        responses: asObject(operation.responses),
        security: operation.security,
        raw: operation,
      };
      operations.push(entry);
      searchDocuments.push(
        makeSearchDocument({
          entityType: 'operation',
          entityId,
          title: operationId ?? `${entry.method} ${entry.path}`,
          qualifiedName: operationId ?? `${entry.method} ${entry.path}`,
          summary: summarizeText(summary, description),
          content: summarizeText(
            operationId,
            entry.method,
            entry.path,
            summary,
            description,
            tagValues.join(' '),
            safeStringify(parameters, 1000),
          ),
          tags: tagValues,
          metadata: {
            method: entry.method,
            path: entry.path,
            operationId,
            deprecated: entry.deprecated,
          },
        }),
      );
    }
  }

  for (const kind of COMPONENT_KINDS) {
    const group = document.components?.[kind];
    if (!group) {
      continue;
    }

    for (const [name, value] of Object.entries(group)) {
      const valueObject = asObject(value);
      const entry: ComponentEntry = {
        entityType: 'component',
        entityId: `component:${kind}:${name}`,
        kind,
        name,
        title: asString(valueObject.title),
        description: asString(valueObject.description),
        raw: value,
      };
      components.push(entry);
      searchDocuments.push(
        makeSearchDocument({
          entityType: kind === 'securitySchemes' ? 'securityScheme' : 'component',
          entityId: entry.entityId,
          title: name,
          qualifiedName: `${kind}.${name}`,
          summary: summarizeText(entry.title, entry.description),
          content: summarizeText(name, kind, entry.title, entry.description, safeStringify(value, 1200)),
          metadata: { kind, name },
        }),
      );

      if (kind === 'securitySchemes') {
        const securityEntry: SecuritySchemeEntry = {
          entityType: 'securityScheme',
          entityId: `securityScheme:${name}`,
          name,
          schemeType: asString(valueObject.type),
          description: asString(valueObject.description),
          raw: value,
        };
        securitySchemes.push(securityEntry);
      }
    }
  }

  return {
    operations,
    components,
    paths,
    tags,
    securitySchemes,
    searchDocuments,
  };
}