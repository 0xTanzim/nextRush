---
'@nextrush/core': patch
'@nextrush/router': patch
---

Core hardening and dispatcher optimization.

- `ctx.next()` called after a route executor or terminal route miss has settled now rejects consistently for every middleware stack length.
- Reboot and failed-boot cleanup: routers no longer accumulate across `close()`/`ready()` cycles, a failed `ready()` removes the decorations and middleware it added, and a `close()` racing an in-flight boot cannot be undone by it. The telemetry observer is sealed once the app is ready or running.
- Thrown non-`Error` values keep their `status` and `code`, and errors raised after the response was committed are logged instead of dropped.
- `use()` validates the whole batch before registering any middleware.
- Faster middleware dispatch with fewer per-request allocations (about 20-28% less time on Node for 2 to 8 sync middleware; 4-8% on Bun).
