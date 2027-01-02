---
"@nextrush/runtime": patch
---

Walk `x-forwarded-for` hop count before consulting `cf-connecting-ip` when `trust` is numeric and `cloudflare: true` is enabled, while keeping `cf-connecting-ip` precedence for explicit CIDR peer allowlists and `x-forwarded-for`-absent edge requests. Closes #110.
