---
"@nextrush/adapter-bun": patch
"@nextrush/adapter-conformance": patch
"@nextrush/adapter-deno": patch
"@nextrush/adapter-edge": patch
"@nextrush/adapter-nextjs": patch
"@nextrush/adapter-node": patch
"@nextrush/adapter-serverless": patch
"@nextrush/class": patch
"@nextrush/cookies": patch
"@nextrush/core": patch
"@nextrush/csrf": patch
"@nextrush/dev": patch
"@nextrush/di": patch
"@nextrush/events": patch
"@nextrush/express-bridge": patch
"@nextrush/openapi": patch
"@nextrush/otel": patch
"@nextrush/profiler": patch
"@nextrush/router": patch
"@nextrush/runtime": patch
"@nextrush/stream": patch
"@nextrush/telemetry": patch
"@nextrush/testing": patch
"@nextrush/types": patch
"@nextrush/validation": patch
"create-nextrush": patch
---

Add per-package `lint` scripts wired into turbo `verify` (task depends on dependency builds for type-aware lint). Tooling-only change: no runtime code changes in any package.
