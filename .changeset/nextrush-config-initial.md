---
"@nextrush/config": minor
"@nextrush/di": minor
"@nextrush/stage-meta": minor
"@nextrush/testing": minor
"@nextrush/types": minor
"nextrush": minor
---

Add `@nextrush/config` (and optional `nextrush/config` umbrella subpath): vendor-agnostic, layered, secret-safe, multi-runtime configuration supporting zero-dependency `env.*` field specs, any Standard Schema v1 validator (`@nextrush/schema`), custom validator functions, `.env`/JSON file loading (`@nextrush/config/files`), remote async secret sources (`loadConfig`), Cloudflare Workers bindings (`defineConfig.fromBinding`), Stage-3 safe direct DI injection via the canonical `DI_TOKEN` protocol (`@nextrush/types`, `@nextrush/stage-meta`, `@nextrush/di`, `@nextrush/testing`), `createConfigToken` for deferred async bootstrap, and deterministic test overrides (`@nextrush/config/testing`).
