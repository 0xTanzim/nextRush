# @nextrush/schema

Portable Standard Schema v1 runtime inspection, freezing, validation, and issue-formatting helpers for NextRush.

## Installation

```bash
pnpm add @nextrush/schema
```

## API

- `readStandardSchema(value, options?)`
- `isStandardSchema(value, options?)`
- `freezeStandardSchemaWrapper(value, options?)`
- `formatStandardIssuePath(path, prefix?)`
- `formatStandardIssues(issues, prefix?)`
- `runStandardSchemaSyncOrAsync(schema, value, onSuccess, onIssues)`
- Re-exported `StandardSchemaV1` compile-time types from `@nextrush/types`.

## Runtime Compatibility

Web-standards only (zero `node:*` imports). Works across Node.js, Bun, Deno, and Cloudflare Workers.
