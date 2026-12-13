---
"@nextrush/types": minor
"@nextrush/errors": minor
"@nextrush/core": minor
"@nextrush/router": minor
"@nextrush/runtime": minor
"@nextrush/di": minor
"@nextrush/adapter-node": minor
"@nextrush/adapter-bun": patch
"@nextrush/class": patch
"@nextrush/body-parser": patch
"@nextrush/telemetry": patch
"nextrush": minor
---

RFC-058: unified dispatch with compiled route tables. One compiled AppIR (sealed per-route stage tables, vetted param constraints, baked mount prefixes) drives a single stage executor shared by the core pipeline, the compiled matcher, and adapter fast paths; mounts bake at registration instead of per-request prefix middleware. Includes a single shared handler-return settler (`settleHandlerReturn` in `@nextrush/types`), case-insensitive param binding that preserves client casing on both matcher paths, mount-prefix path stripping parity for baked routes, boot-position mount dispatch, and AX trace/doctor fixes for baked mounts. Response shapes, error bodies, and public route APIs are unchanged.
