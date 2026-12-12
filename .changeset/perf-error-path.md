---
"@nextrush/core": patch
"@nextrush/errors": patch
"@nextrush/runtime": patch
---

Faster error handling and async dispatch: depth-1 cause fast paths and allocation-light envelope construction in `@nextrush/errors`, a single-barrier async error fold in the web runner (identical error bodies preserved), a bounded clone cache for repeated bare-JSON responses, and a path-array sanitizer in the default error response. Measured −4.7% instructions/req on a 100%-error workload (Bun, fixed-rate interleaved A/B); error response shapes unchanged.
