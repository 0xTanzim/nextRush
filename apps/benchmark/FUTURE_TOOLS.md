# Benchmark Load-Driver & Profiling Roadmap

Reference for load-testing and diagnostic tools integrated into `apps/benchmark/`.

## 1. Current Drivers (`src/drivers/index.js`)

| Driver | Language | Mode | Best For | Publishable | Status |
|---|---|---|---|---|---|
| `wrk` | C / LuaJIT | Closed-loop | Peak raw throughput (RPS) with minimal client overhead | Yes | Active (default) |
| `oha` | Rust (`1.17.0`) | Open-loop + Closed-loop | Coordinated-omission-corrected latency & exact goodput (`--rate`, `--rate-sweep`) | Yes | Active + EC2 `setup.sh` |
| `wrk2` | C / HdrHistogram (`4.0.0`) | Open-loop | Constant-throughput HTTP/1.1 cross-check against `oha` | Yes | Active |
| `bombardier` | Go (`fasthttp`, `v1.2.6`) | Closed-loop | Optional diagnostic cross-check (`fasthttp` Host-header caveat) | No (`DIAGNOSTIC_ONLY`) | Optional |
| ~~`k6`~~ | Go / JS | Scripted VUs | Retired from harness driver registry — replaced by `wrk2` + `oha` | Removed | Retired |
| ~~`autocannon`~~ | Node.js | Closed-loop | Retired — replaced by `wrk` and `oha` | Removed | Removed |

## 2. Candidate Future Load Drivers

| Tool | Language | Protocol / Feature Edge | Why Add It |
|---|---|---|---|
| **Bombardier** | Go (`fasthttp`) | HTTP/1.1, HTTP/2, TLS, JSON output | Very fast Go-based `wrk` alternative with built-in JSON stats and HTTP/2 support |
| **Fortio** | Go | HTTP/1.1, HTTP/2, gRPC, QPS pacing | Built-in QPS pacing (open-loop) + histogram export for service-mesh / microservice comparisons |
| **ghz** | Go | gRPC (`proto` / reflection) | Dedicated gRPC benchmarking when NextRush adds gRPC / RPC transport suites |
| **Vegeta** | Go | Constant-rate attack (`-rate`) | Simple, deterministic open-loop latency testing with native JSON/HDR histogram output |
| **rewrk** | Rust (`hyper` / `tokio`) | HTTP/1.1, HTTP/2 | Modern Rust `wrk` successor with clean JSON output and multi-protocol support |

## 3. How to Add a New Driver

1. Create `src/drivers/<tool>.js` exporting the driver descriptor (`id`, `publishable`, `openLoop`, `run(...)`) matching existing drivers in `src/drivers/`.
2. Register it in `src/drivers/index.js` (`DRIVER_REGISTRY`). `--tool`, `--help`, `--describe`, and `doctor.js` pick it up automatically.
3. Add unit tests in `src/__tests__/drivers/` and verify with `pnpm --filter nextrush-benchmark test && pnpm --filter nextrush-benchmark lint`.

## 4. Implemented 2026 Profiling & Diagnostic Stack

| Tool | Focus | Where It Runs in NextRush |
|---|---|---|
| **5-Layer X-Ray (`bench:xray`)** | Sequential Wire/Tail (`wrk`+`oha`), PMU, CPU flame, GC/ELU/Mem, OS/Cold-start | `scripts/xray.mjs`, `scripts/xray-diff.mjs`, closed-loop `scripts/perf-loop.mjs` |
| **[@platformatic/flame](https://github.com/platformatic/flame)** (`^1.7.0`) | Node 26 CPU/heap `.pb` flamegraphs & markdown hotspots (`SIGUSR2`) | Replaces unmaintained `Clinic.js` inside `xray.mjs` Pass 3 & `scripts/profile.js` |
| **Node 26 `monitorEventLoopDelay()` + `--trace-gc-nvp`** | Event-loop tail latency & JSON GC pause breakdown | Pass 4 in `xray.mjs`, `scripts/gc-profile.mjs`, and `run.js --gc-pass` |
| **[hyperfine](https://github.com/sharkdp/hyperfine)** (`1.20.0`) | Statistical CLI & startup benchmarking | `scripts/startup-hyperfine.mjs` (`bench:startup`) and Pass 5 in `xray.mjs` |
| **Open-Loop `--rate-sweep` (`oha`)** | Latency-vs-RPS curves (`p50/p95/p99/p99.9`) & EC2 install | `run.js --rate-sweep`, `src/cloud/cloud-remote.js`, `REPORT.md` |
