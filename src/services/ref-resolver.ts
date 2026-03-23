import type { OpenApiDocument } from '../types.js';
import { asObject } from '../utils/json.js';

function decodePointerSegment(segment: string): string {
  return segment.replace(/~1/g, '/').replace(/~0/g, '~');
}

export function resolveRef(document: OpenApiDocument, canonicalUrl: string, ref: string): { resolved: unknown; chain: string[] } {
  const url = new URL(ref, canonicalUrl);

  if (url.origin !== new URL(canonicalUrl).origin || url.pathname !== new URL(canonicalUrl).pathname || !url.hash) {
    throw new Error('Only same-document refs are supported in this server version.');
  }

  const chain: string[] = [];
  const visited = new Set<string>();
  let currentRef = url.hash;
  let current: unknown = document;

  while (currentRef) {
    if (visited.has(currentRef)) {
      throw new Error(`Circular ref detected: ${currentRef}`);
    }

    visited.add(currentRef);
    chain.push(currentRef);

    const pointer = currentRef.startsWith('#') ? currentRef.slice(1) : currentRef;
    const parts = pointer.split('/').filter(Boolean).map(decodePointerSegment);
    current = document;

    for (const part of parts) {
      const objectValue = asObject(current);
      current = objectValue[part];
      if (typeof current === 'undefined') {
        throw new Error(`Unable to resolve ref segment: ${part}`);
      }
    }

    const objectValue = asObject(current);
    const nestedRef = typeof objectValue.$ref === 'string' ? objectValue.$ref : undefined;
    currentRef = nestedRef ?? '';
  }

  return { resolved: current, chain };
}

export function expandNestedRefs(
  document: OpenApiDocument,
  canonicalUrl: string,
  value: unknown,
  remainingDepth: number,
  activeRefs = new Set<string>(),
): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => expandNestedRefs(document, canonicalUrl, item, remainingDepth, activeRefs));
  }

  if (typeof value !== 'object' || value === null) {
    return value;
  }

  const objectValue = asObject(value);
  const ref = typeof objectValue.$ref === 'string' ? objectValue.$ref : undefined;

  if (ref) {
    if (remainingDepth <= 0 || activeRefs.has(ref)) {
      return { ref };
    }

    const resolved = resolveRef(document, canonicalUrl, ref);
    const nextActiveRefs = new Set(activeRefs);
    nextActiveRefs.add(ref);

    return {
      ref,
      object: expandNestedRefs(document, canonicalUrl, resolved.resolved, remainingDepth - 1, nextActiveRefs),
    };
  }

  return Object.fromEntries(
    Object.entries(objectValue).map(([key, item]) => [key, expandNestedRefs(document, canonicalUrl, item, remainingDepth, activeRefs)]),
  );
}