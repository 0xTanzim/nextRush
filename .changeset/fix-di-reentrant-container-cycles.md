---
"@nextrush/di": patch
---

Throw `CircularDependencyError` when a factory re-enters resolution of an in-flight token through `CONTAINER`, in both the base container and the compiled container, instead of recursing until the stack overflows.
