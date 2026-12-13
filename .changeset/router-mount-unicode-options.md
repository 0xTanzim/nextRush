---
"@nextrush/router": minor
---

Fix `router.mount()` for non-ASCII routes and matching-options mismatches. Mounting a child router whose routes contain non-ASCII static segments (for example `/café`) previously threw a spurious `NR_RTR_ROUTE_CONFLICT`; the mount copy now deduplicates trie nodes that registration aliases under raw and percent-encoded keys. `router.mount()` also baked child routes while silently ignoring child `caseSensitive`/`strict`/`decode` options that differed from the parent; it now fails fast with `NR_RTR_MOUNT_OPTIONS_MISMATCH` naming the differing options. To preserve differing child matching options, mount through `app.route()`, which keeps child semantics, or create both routers with the same matching options.
