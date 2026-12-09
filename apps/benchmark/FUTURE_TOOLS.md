# Future Benchmark Load-Driver Roadmap

Reference for modern load-testing tools to evaluate and integrate into `src/drivers/` alongside the currently supported drivers (`wrk`, `oha`, `k6`, `autocannon`).

## 1. Current Drivers (`src/drivers/index.js`)

| Driver | Language | Mode | Best For | Publishable |
|---|---|---|---|---|
| `wrk` | C / LuaJIT | Closed-loop | Peak raw throughput (RPS) with minimal client overhead | Yes |
| `oha` | Rust | Open-loop + Closed-loop | Coordinated-omission-corrected latency (`--rate`) & HTTP/2 | Yes |
| `k6` | Go / JS | Scripted VUs | Complex multi-step API flows and thresholds | Exploratory |
| `autocannon` | Node.js | Closed-loop | Zero-native-install Node baseline | Exploratory |

## 2. Candidate Future Tools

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

## 4. Open-Loop Rate-Sweep Priority (`oha`)

`src/drivers/oha.js` is already implemented, but `cloud-bench.js`'s `setup.sh` does not yet install `oha` on EC2 and `run.js` does not yet have a `--rate-sweep` mode. Prioritizing `oha -q <rps>` sweeps (e.g. `20k -> 100k req/s`) will produce coordinated-omission-free **latency-vs-RPS curves** alongside closed-loop `wrk` peak throughput.
