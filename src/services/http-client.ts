export interface FetchDocumentResult {
  status: number;
  body?: string | undefined;
  etag?: string | undefined;
  lastModified?: string | undefined;
}

export class HttpClient {
  constructor(private readonly timeoutMs: number) {}

  async fetchDocument(url: string, cacheHeaders?: { etag?: string | undefined; lastModified?: string | undefined }): Promise<FetchDocumentResult> {
    const headers = new Headers({
      Accept: 'application/json, application/yaml, application/x-yaml, text/yaml, text/plain;q=0.9, */*;q=0.8',
      'User-Agent': 'openapi-mcp/1.0.0',
    });

    if (cacheHeaders?.etag) {
      headers.set('If-None-Match', cacheHeaders.etag);
    }

    if (cacheHeaders?.lastModified) {
      headers.set('If-Modified-Since', cacheHeaders.lastModified);
    }

    const response = await fetch(url, {
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (response.status === 304) {
      return {
        status: 304,
        etag: response.headers.get('etag') ?? undefined,
        lastModified: response.headers.get('last-modified') ?? undefined,
      };
    }

    if (!response.ok) {
      throw new Error(`Failed to fetch OpenAPI document: HTTP ${response.status} ${response.statusText}`);
    }

    return {
      status: response.status,
      body: await response.text(),
      etag: response.headers.get('etag') ?? undefined,
      lastModified: response.headers.get('last-modified') ?? undefined,
    };
  }
}