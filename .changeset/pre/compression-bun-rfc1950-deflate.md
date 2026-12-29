---
"@nextrush/compression": patch
---

Use RFC 1950 zlib-wrapped deflate instead of raw RFC 1951 `Bun.deflateSync` on Bun, align async `CompressionInfo.ratio` with `compressedSize / originalSize`, and reject unsupported Brotli upfront in `compressData` / `compressToBuffer` before running fallback gzip compression.
