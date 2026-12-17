---
'@nextrush/router': patch
---

Register percent-encoded aliases for static path segments that contain spaces so `/a b` matches `/a%20b` request targets (GitHub #82 residual).
