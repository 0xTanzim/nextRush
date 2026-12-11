---
"@nextrush/class": minor
"@nextrush/dev": minor
---

`RegisteredApplication` now exposes the core application it was registered on as `application`, so `nextrush` AX commands (`tree`, `routes`, `request`, and others) work on entries that export only the `registerModuleAsync()` result. Shutdown errors from module bootstrap are reported to stderr instead of being dropped.
