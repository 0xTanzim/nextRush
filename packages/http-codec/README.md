# @nextrush/http-codec

Portable L0 HTTP, wire, network, encoding, stream, and prototype-safe metadata codecs for NextRush.

## Installation

```bash
pnpm add @nextrush/http-codec
```

## Subpaths

- `@nextrush/http-codec/http` — `HTTP_METHODS`, `HttpStatus`, `ContentType`, `methodToId`, `isBodylessMethod`, `isMutatingMethod`, `hdrBit`, `isCookieOws`, `isHttpToken`
- `@nextrush/http-codec/net` — `parseIpv4Int`, `isValidIpv4`, `parseIpv6Groups`, `isValidIpv6`, `isIpInCidr`, `isPrivateOrMetadataHost`
- `@nextrush/http-codec/encoding` — `constantTimeEqual`, `toBase64`, `toBase64Url`, `fromBase64Url`, `createHmacKeyCache`
- `@nextrush/http-codec/time` — `monotonicNowMs`
- `@nextrush/http-codec/thenable` — `isThenable`, `createRetryableLazy`
- `@nextrush/http-codec/text` — `hasDotSegment`, `escapeHtml`, `isValidUuid`, `safeDecodeURIComponent`, `parseSizeLimit`, `formatBytes`, `utf8ByteLength`, `isNodeReadable`, `readStreamBounded`, `hasCtlChar`, `hasControlChar`, `matchesSegmentPrefix`, `encodeLiteralUriSpecials`, `resolveMountPathEquivalence`, `normalizeAxExplainPath`, `collectCollapsedDuplicatePaths`
- `@nextrush/http-codec/metadata` — `DEFAULT_MAX_PROTO_DEPTH`, `readDescriptorChain`, `readDataProperty`, `isPlainMetadataContainer`

## Runtime Compatibility

Web-standards only (zero `node:*`, `process`, or `Buffer` imports). Works on Node.js, Bun, Deno, and Cloudflare Workers.
