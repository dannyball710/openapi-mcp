import { join } from "node:path";

const DEFAULT_CACHE_TTL_SECONDS = 900;
const DEFAULT_HTTP_TIMEOUT_MS = 60 * 1000;

function parseBoolean(value: string | undefined): boolean {
  return value === "1" || value === "true";
}

function parseNumber(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export const appConfig = {
  cacheDir: join(process.cwd(), ".cache", "openapi-mcp"),
  defaultCacheTtlMs:
    parseNumber(
      process.env.OPENAPI_MCP_CACHE_TTL_SECONDS,
      DEFAULT_CACHE_TTL_SECONDS,
    ) * 1000,
  httpTimeoutMs: parseNumber(
    process.env.OPENAPI_MCP_HTTP_TIMEOUT_MS,
    DEFAULT_HTTP_TIMEOUT_MS,
  ),
  allowPrivateHosts: parseBoolean(process.env.OPENAPI_MCP_ALLOW_PRIVATE_HOSTS),
  maxSearchResults: parseNumber(process.env.OPENAPI_MCP_MAX_SEARCH_RESULTS, 25),
  maxRegexLength: parseNumber(process.env.OPENAPI_MCP_MAX_REGEX_LENGTH, 120),
};
