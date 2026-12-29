---
"@nextrush/types": patch
"@nextrush/errors": patch
"@nextrush/core": patch
"@nextrush/router": patch
"@nextrush/runtime": patch
"@nextrush/adapter-node": patch
"nextrush": patch
"@nextrush/class": patch
"@nextrush/stream": patch
"@nextrush/websocket": patch
"@nextrush/express-bridge": patch
"@nextrush/compression": patch
"@nextrush/form-data": patch
"@nextrush/rate-limit": patch
"@nextrush/static": patch
"@nextrush/template": patch
"create-nextrush": patch
---

Remediate Red Team findings #94–#114 (except #100 closed and #110 deferred): canonicalize paths before global guards, contain static/form-data symlink escapes, serialize async rate-limit consume per key, harden template attribute escaping and production error envelopes, enforce strict class guard boolean semantics, wake stream abort waiters, require CORS boot audit coverage, reject unauthorized Edge WebSocket upgrades, keep express-bridge response header store parity, canonicalize IPv6 rate-limit keys, validate wildcard registrations, pad compressible bodies against BREACH length oracles, and refuse create-nextrush scaffold writes that escape the target directory or overwrite symlinks. Also own response-header Symbol.for keys in `@nextrush/types` and drop Scorecard job-level env that broke `publish_results`.
