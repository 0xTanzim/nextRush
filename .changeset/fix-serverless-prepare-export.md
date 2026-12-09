---
"@nextrush/adapter-serverless": patch
---

Include `src/packaging.ts` in `tsdown.config.ts` build entries so the `./prepare` export (`dist/packaging.js` and `dist/packaging.d.ts`) is emitted.
