---
"@nextrush/form-data": major
---

Split Node.js `DiskStorage` into the dedicated `@nextrush/form-data/disk` subpath export so the root `@nextrush/form-data` bundle remains 100% runtime-portable with zero `node:*` imports. Harden `DiskStorage` with `O_NOFOLLOW` / `O_EXCL` atomic opens and clean up aborted streams on `readableToWebStream`.
