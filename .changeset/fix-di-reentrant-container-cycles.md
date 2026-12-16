---
"@nextrush/di": patch
---

Throw `CircularDependencyError` when a factory re-enters resolution of an in-flight token through `CONTAINER`, in both the base container and the compiled container, instead of recursing until the stack overflows. Independent route-plan invocations also keep separate resolution chains, so a transient controller that starts a nested `app.fetch()` does not trigger a false cycle when `CONTAINER` is enabled elsewhere.
