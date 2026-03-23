import { isIP } from 'node:net';

const PRIVATE_IPV4_PATTERNS = [
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
];

function isPrivateIpAddress(hostname: string): boolean {
  if (hostname === '::1') {
    return true;
  }

  if (isIP(hostname) === 4) {
    return PRIVATE_IPV4_PATTERNS.some((pattern) => pattern.test(hostname));
  }

  if (isIP(hostname) === 6) {
    return hostname.toLowerCase().startsWith('fc') || hostname.toLowerCase().startsWith('fd');
  }

  return false;
}

export function canonicalizeUrl(input: string): string {
  const url = new URL(input);

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Unsupported URL protocol: ${url.protocol}. Only http and https are allowed.`);
  }

  url.hash = '';
  url.searchParams.sort();

  return url.toString();
}

export function assertAllowedUrl(input: string, allowPrivateHosts: boolean): string {
  const canonicalUrl = canonicalizeUrl(input);
  const url = new URL(canonicalUrl);
  const hostname = url.hostname.toLowerCase();

  if (allowPrivateHosts) {
    return canonicalUrl;
  }

  if (
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    isPrivateIpAddress(hostname)
  ) {
    throw new Error(
      'Private or loopback hosts are blocked by default. Set OPENAPI_MCP_ALLOW_PRIVATE_HOSTS=1 to allow them.',
    );
  }

  return canonicalUrl;
}