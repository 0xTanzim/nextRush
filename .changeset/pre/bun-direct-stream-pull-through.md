---
"@nextrush/adapter-bun": minor
---

Bun direct streams are now pull-driven end to end. The stream sink resolves dispatch as soon as the stream is committed (first write or close), so the `Response` reaches `Bun.serve` immediately and Bun `pull` drives production instead of the producer buffering the whole stream first. Buffered writes apply backpressure above 1 MiB pending (the write promise resolves on the next pull; disconnect rejects waiting writes with `StreamAbortedError`), so streams no longer fail at the previous 64 MiB pre-pull pending bound. Producer errors before the first write still fail the request with a 500; errors after commit close the stream with the error. Because dispatch settles at commit, the request timeout no longer covers the streaming body after commit, and middleware downstream of `next()` runs while production continues in the background.
