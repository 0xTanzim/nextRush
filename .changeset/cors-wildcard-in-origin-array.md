---
'@nextrush/cors': patch
---

Warn at configuration time (outside production) when an `origin` array contains `'*'`. Array entries are matched literally, so `cors({ origin: ['*'] })` rejected every origin with no diagnostic. Matching behavior is unchanged. Fixes [#182](https://github.com/0xTanzim/nextRush/issues/182).
