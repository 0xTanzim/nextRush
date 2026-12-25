---
"@nextrush/helmet": minor
---

Validate `reportingEndpoints` synchronously during `helmet()` construction instead of deferring invalid-config errors to request time. Matches the fail-fast behavior already enforced by `hsts`, `contentSecurityPolicy`, `permissionsPolicy`, and `clearSiteData` (ADR-0044 Security-default 1).
