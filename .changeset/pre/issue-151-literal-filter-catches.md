---
'@nextrush/class': minor
---

Support explicit `catches?: readonly ErrorConstructor[]` error scoping on object-literal `ExceptionFilter` objects so literals no longer silently degrade to catch-all (`catchTypes: []`). Validates `catches` entries fail-fast with `CLASS_INVALID_FILTER_CATCHES`, copies the constructor list to prevent post-compile mutation, and handles null-prototype filter literals safely while preserving `@Catch(...)` class instances and bare literal catch-all fallbacks (#151).
