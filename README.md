# openapi-mcp

TypeScript MCP server for loading one OpenAPI document, finding the API you need, and reading request and response structure without flooding the client with the whole spec.

## What This Server Is For

This server is optimized for two jobs:

1. Find the API operation you want to use.
2. Read that API's request and response structure, then resolve refs only when you actually need them.

The tool design stays intentionally small:

- `openapi_load_spec` loads and caches one remote OpenAPI document.
- `openapi_find_api` helps you find the right operation.
- `openapi_get_api_details` returns a lightweight request and response overview.
- `openapi_get_ref_details` resolves the referenced component objects on demand.

## Requirements

- Node.js 22 or newer
- A remote OpenAPI document served over `http` or `https`

## Install

```bash
npm install
```

## MCP Client Configuration

Example `mcp.json` entry:

```json
{
	"servers": {
		"openapi-mcp": {
			"command": "npx",
			"args": ["-y", "github:dannyball710/openapi-mcp"],
			"type": "stdio"
		}
	}
	}
```

## Run

Run the server directly from source over stdio:

```bash
npm run dev
```

Build and run the compiled output:

```bash
npm run build
npm start
```

## Recommended Workflow

Use the tools in this order:

1. `openapi_load_spec`
2. `openapi_find_api`
3. `openapi_get_api_details`
4. `openapi_get_ref_details`

This keeps responses small and makes it easier for an MCP client to focus on the current task.

## Tool Reference

### `openapi_load_spec`

Use this first. It fetches the remote OpenAPI document, validates and normalizes it, builds search indexes, and stores the result in the local cache.

Input:

- `url`: Remote OpenAPI document URL. Only `http` and `https` are allowed. JSON and YAML are both supported.
- `forceRefresh`: Optional. When `true`, the server ignores the current cached copy and fetches the source again.

Returns:

- `specId`: Stable identifier for the loaded spec
- `url`: Canonicalized spec URL
- `title`, `version`, `description`
- `totalOperations`, `totalPaths`
- `validationWarnings`: Up to the first 10 validation warnings
- `hasValidationWarnings`

Typical use:

```json
{
	"url": "https://example.com/openapi.json"
}
```

### `openapi_find_api`

Search API operations inside one loaded spec. This tool is designed to answer: "Which endpoint should I call?"

Input:

- `specId`: Optional. Use the `specId` returned by `openapi_load_spec` when the spec is already cached.
- `url`: Optional. Load or resolve the spec from cache when `specId` is not provided.
- `query`: Optional search text or regex.
- `method`: Optional HTTP method filter such as `GET`, `POST`, `PUT`, `PATCH`, or `DELETE`.
- `tag`: Optional OpenAPI tag filter.
- `limit`: Optional max result count. Defaults to `OPENAPI_MCP_MAX_SEARCH_RESULTS`.

Search behavior:

- Plain text runs automatic exact match, contains match, and fuzzy match.
- Regex supports grep-style input such as `login|signin|oauth`, `^GET /orders`, or `/create.*order/i`.
- If `query` is omitted, the tool lists operations and only applies `method` and `tag` filters.

Returns:

- `specId`
- `items[]` with `operationId`, `method`, `path`, `summary`, `description`, and `tags`

Typical use:

```json
{
	"specId": "<specId from openapi_load_spec>",
	"query": "create order",
	"method": "POST"
}
```

Regex example:

```json
{
	"specId": "<specId from openapi_load_spec>",
	"query": "/order|orders/i"
}
```

### `openapi_get_api_details`

Return one operation's request and response overview. This tool is designed to answer: "What do I need to send, and what comes back?"

The response is intentionally lightweight. When a request body or response schema points to a component object, the tool returns the ref instead of expanding the full object inline.

Input:

- `specId`: Optional cached spec identifier.
- `url`: Optional spec URL when `specId` is not provided.
- `operationId`: Optional exact OpenAPI `operationId`.
- `method`: Optional HTTP method used together with `path` when `operationId` is not provided.
- `path`: Optional exact OpenAPI path used together with `method`.

You must provide either:

- `operationId`, or
- `method` and `path`

Returns:

- `specId`
- `api`: `operationId`, `method`, `path`, `summary`, `description`, `tags`
- `request.parameters[]`: parameter summaries or refs
- `request.requestBody`: request body summary or ref
- `responses[]`: response status code plus response summary or ref

Typical use:

```json
{
	"specId": "<specId from openapi_load_spec>",
	"operationId": "createOrder"
}
```

### `openapi_get_ref_details`

Resolve one or more same-document refs such as `#/components/schemas/Order`. This tool is used after `openapi_get_api_details` when you need the actual schema or component content behind returned refs.

Input:

- `specId`: Optional cached spec identifier.
- `url`: Optional spec URL when `specId` is not provided.
- `refs`: One or more same-document refs to resolve.
- `childRefDepth`: Optional nested ref expansion depth.

`childRefDepth` behavior:

- `0`: Keep nested child refs as ref only.
- `1`: Expand direct child refs.
- `2+`: Expand deeper nested refs.

Returns:

- `specId`
- `items[]`
- For each item:
	- `ref`
	- `ok`
	- `chain`: the ref resolution chain
	- `object`: resolved object content when successful
	- `error`: error message when resolution fails

Typical use:

```json
{
	"specId": "<specId from openapi_load_spec>",
	"refs": [
		"#/components/schemas/Order",
		"#/components/schemas/CreateOrderRequest"
	],
	"childRefDepth": 1
}
```

## End-To-End Example

1. Load the spec.

```json
{
	"tool": "openapi_load_spec",
	"arguments": {
		"url": "https://example.com/openapi.json"
	}
}
```

2. Find the endpoint.

```json
{
	"tool": "openapi_find_api",
	"arguments": {
		"specId": "<returned specId>",
		"query": "create order"
	}
}
```

3. Read the operation details.

```json
{
	"tool": "openapi_get_api_details",
	"arguments": {
		"specId": "<returned specId>",
		"operationId": "createOrder"
	}
}
```

4. Resolve any refs returned by the previous step.

```json
{
	"tool": "openapi_get_ref_details",
	"arguments": {
		"specId": "<returned specId>",
		"refs": ["#/components/schemas/CreateOrderRequest"],
		"childRefDepth": 1
	}
}
```

## How Loading And Caching Work

When a spec is loaded, the server:

1. Canonicalizes the URL.
2. Blocks private or loopback hosts by default.
3. Fetches the document with cache validation headers when possible.
4. Parses JSON or YAML.
5. Upgrades Swagger documents when needed.
6. Sanitizes the parsed OpenAPI document.
7. Collects validation warnings.
8. Builds indexes for operations and search.
9. Saves the snapshot to the local cache.

Cache keys are based on the canonical URL, not the raw input string.

## Search Notes

- Plain text search is not only fuzzy search. It tries exact match, contains match, then fuzzy match.
- Regex patterns are length-limited to protect the server from overly large patterns.
- Search is focused on operations. It looks at summary, description, tags, method, and path related content.

## Ref Resolution Notes

- Only same-document refs are supported in this server version.
- External refs and cross-file refs are not supported.
- Circular refs are detected and reported.
- `childRefDepth` expands nested refs inline so clients do not have to resolve every child ref separately.

## Validation Behavior

This server uses best-effort loading.

- Invalid or imperfect OpenAPI documents may still load successfully.
- Validation issues are returned as warnings instead of blocking the whole spec whenever possible.

This is useful for real-world Swagger and OpenAPI documents that are usable in practice but not perfectly valid.

## Configuration

- `OPENAPI_MCP_CACHE_TTL_SECONDS`: Cache TTL in seconds. Default: `900`
- `OPENAPI_MCP_HTTP_TIMEOUT_MS`: Remote fetch timeout in milliseconds. Default: `60000`
- `OPENAPI_MCP_MAX_SEARCH_RESULTS`: Default max result count for `openapi_find_api`. Default: `25`
- `OPENAPI_MCP_MAX_REGEX_LENGTH`: Maximum regex pattern length accepted by `openapi_find_api`. Default: `120`
- `OPENAPI_MCP_ALLOW_PRIVATE_HOSTS`: Set to `1` or `true` to allow `localhost`, `.local`, and private IP URLs. Disabled by default.

## Development

Install dependencies and build:

```bash
npm install
npm run build
```

Run from source:

```bash
npm run dev
```

Run the compiled build:

```bash
npm start
```

## Publish Checklist

Before telling users to run `npx -y openapi-mcp`, make sure:

1. the package is published to npm under the expected package name
2. the published version includes the `dist` directory
3. the target environment is running Node.js 22 or newer
4. the MCP client is configured to launch the package over stdio

## Test

This repository currently uses build verification as the default test step:

```bash
npm test
```

For manual verification, use a real OpenAPI URL and walk through this flow:

1. `openapi_load_spec`
2. `openapi_find_api`
3. `openapi_get_api_details`
4. `openapi_get_ref_details`

This validates the full developer workflow the server is designed to support.