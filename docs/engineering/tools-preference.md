# NextRush Performance Engineering — Tools Preference & Inventory

Canonical reference of installed performance, tracing, HTTP load-testing, and binary inspection tools on the Fedora Linux workstation (`x86_64`, Intel Core i5-8300H, 4 cores / 8 threads). Inventory verified `2026-12-12`; runtimes: `node 26.12.1`, `bun 1.4.5`, `deno 2.9.8`.

## Installed Tool Inventory & Verified Commands

### CPU Profiling & Benchmarking
- **`@platformatic/flame`** (`1.7.0`, workspace `apps/benchmark`) — Node 26 CPU/heap `.pb` profiling via `SIGUSR2` + LLM-readable markdown call trees (`pprof-to-md`), replacing unmaintained `Clinic.js`. **Broken on this host (probed 2026-12-12):** its native prebuild lookup resolves the electron ABI and exits 1 under Node 26.12.1 — use `node --cpu-prof` / Bun `node:inspector` `Profiler` instead until a fixed prebuild lands.
- **`perf`** (`7.3.8-200.fc44.x86_64`, `/usr/bin/perf`) — PMU sampling/counters (`cycles:u`, `instructions:u`, `L1-icache-load-misses:u`). Note: `/proc/sys/kernel/perf_event_paranoid` is `2`, so user-space `:u` counters and sampling work without `sudo`; kernel-space events, `perf c2c`, and uncore IMC/CBox counters are unavailable at this level (probed 2026-12-12), and complete Top-Down (`-M TopdownL1`) is not supported on this Skylake CPU.
- **`samply`** (`0.13.1`, `~/.cargo/bin/samply`) — Cross-layer native+JIT sampling into Firefox Profiler format. Recording requires `perf_event_paranoid <= 1` (blocked here); importing an externally captured `perf.data` is the untested workaround.
- **`hyperfine`** (`1.20.0`, `/usr/bin/hyperfine`) — CLI startup, cold-start (`pnpm --filter nextrush-benchmark bench:startup`), and multi-run statistical wall-clock comparison with warmup and outlier detection.
- **5-Layer X-Ray & Loop Suites** — Sequential isolated diagnostics via `pnpm --filter nextrush-benchmark bench:xray`, `pnpm --filter nextrush-benchmark bench:xray:diff`, `pnpm --filter nextrush-benchmark bench:loop`, `pnpm --filter nextrush-benchmark bench:gc`, and `pnpm --filter nextrush-benchmark bench:rate-sweep`. Legacy `Clinic.js` and `autocannon` are removed/banned.

### Kernel & System Tracing
- **`bpftrace`** (`v0.24.2`, `/usr/bin/bpftrace`) — eBPF uprobes/tracepoints (requires `CAP_BPF`/`CAP_PERFMON` or `sudo`). Verified here only for a `BEGIN` probe (2026-12-12); sched tracepoints are blocked because tracefs is root-only — do not claim off-CPU data from this host without a fresh probe.
- **`bcc-tools`** — Python/BPF tracing utilities.
- **`strace`** (`7.3`, `/usr/bin/strace`) — Syscall trace & summary (`-c`, `-f`, `-e trace=network,file`) for startup file-open storms, `futex` contention, and socket calls. *(Adds high overhead; diagnostic only, never inside timed throughput runs.)*

### Memory Profiling
- **`heaptrack`** (`1.5.0`, `/usr/bin/heaptrack`) — Native heap allocation flamegraphs / RSS attribution.
- **`valgrind`** (`valgrind-3.27.1`, `/usr/bin/valgrind`) — Callgrind/Cachegrind/Massif offline analysis (non-JIT / C++ runtime inspection).

### HTTP Benchmarking
- **`wrk`** (`4.2.0`, `/usr/local/bin/wrk`) — HTTP/1.1 throughput & latency benchmarking (`dev-check wire`, Lua POST scripts).
- **`oha`** (`1.17.0`, `~/.cargo/bin/oha`) — HTTP load generator with latency distribution histograms and coordinated-omission awareness.

### System Monitoring & Power/Frequency Controls
- **`sysstat`** (`pidstat`, `iostat`, `mpstat` under `/usr/bin/`) — Per-process CPU/context-switch/page-fault monitoring and core utilization breakdown.
- **`kernel-tools`** (`cpupower`, `turbostat` under `/usr/bin/`) — Inspect/pin CPU governor (`powersave` vs `performance`) and monitor Intel Turbo/throttling during multi-run sweeps.

### Network Analysis
- **`iperf3`** (`3.22`, `/usr/bin/iperf3`) — Loopback / NIC baseline saturation check.
- **`tcpdump`** (`4.99.6`, `/usr/bin/tcpdump`) & **`wireshark-cli`** (`tshark`, `/usr/bin/tshark`) — Packet framing, HTTP/1.1 keep-alive reuse, TCP `NODELAY`/FIN/RST inspection.
- **`nghttp2`** (`h2load`, `nghttp` under `/usr/bin/`) — HTTP/2 multiplex load testing & frame inspection (for Node TLS/H2 paths).

### Native Debugging & Binary Analysis
- **`gdb`** (`18.1-1.fc44`, `/usr/bin/gdb`), **`elfutils`** (`readelf`), **`binutils`** (`objdump`), **`pahole`** (`v1.32`, `/usr/bin/pahole`), `dwarves` / `libdwarves1`.

### Process & Resource Inspection
- **`lsof`** (`/usr/bin/lsof`) & **`numactl`** (`2.0.19`, `/usr/bin/numactl`).
- **`jq`** — JSON extraction for `oha --output-format json` and `perf stat -x ,` pipelines.
- **Supporting packages:** `pcp-conf`, `pcp-libs`, `pcp-selinux-import` (`pmrep` not in PATH; check `pcp` subcommands if needed).

---

## Operating Rules for Benchmarking & Profiling

1. **Discover before running:** Verify exact binary name, path, and permissions before invoking; do not reinstall tools already present. Confirm any unverified flag in the current session (`--help`) before use, and bound every call with a timeout — expiry means "no result", never "no difference".
2. **Choose tool by question:** Use `hyperfine`/`perf stat` for cold start and `L1I`/`IPC`, `wrk`/`oha`/`h2load` for HTTP throughput, `pidstat`/`strace` for syscalls/scheduler stalls, and runtime profilers (`--cpu-prof`, `--print-bytecode`, Bun CPU profile) for JS/TS attribution.
3. **Sequential 5-Layer Isolation:** Never run `--trace-gc`, `strace`, `perf`, or CPU profilers during headline throughput/latency passes. Use `pnpm --filter nextrush-benchmark bench:xray` for sequential isolated passes and keep warmup `>=15s`, steady-state `>=30s` (`SMOKE_ONLY` if shorter).
4. **Full provenance & reproducibility:** Always record exact command, tool version, runtime version (`node -v`, `bun -v`, `deno -V`), CPU governor (`powersave` vs `performance`), core pinning (`taskset` / disjoint physical cores), raw metrics, and limitations (`perf_event_paranoid`, Turbo Boost throttling, container/VM counters).
5. **Version checks are not capability proof:** Only claim PMU or eBPF profiling worked if the actual probe succeeded in the current session.
6. **Hardcore verification standard:** Follow [`agent-evidence-and-tooling-guideline.md`](./agent-evidence-and-tooling-guideline.md) (`G0 -> G5` gate chain, randomized interleaved pairs, bootstrap CI, loadgen `< 70%` CPU, and mechanical controls) for every performance investigation and claim.

## Empirically Verified Tool Traps (Fedora Workstation, `i5-8300H`)

- **`perf stat`:** Outputs CSV (`-x ,`) on **`stderr`**, not `stdout`. Requires `:u` user-space suffix under `perf_event_paranoid = 2` (`Task/process -p <pid>` verified working cleanly on active Node/Bun/Deno processes at `100.00%` mux scaling).
- **`oha`:** Requires explicit duration unit (`-z 3s`); combine `-q <rate>` + `--worker-threads 2` + `--stats-success-breakdown` + `--output-format json` with `taskset -c 1,2` disjoint from the server (`-c 3,7`).
- **Process `/proc` CPU:** Read `/proc/<pid>/stat` (it already counts every thread, including exited ones; summing `task/*/stat` would drop exited threads), parsing strictly after `lastIndexOf(')') + 2` (`utime = fields[11]`, `stime = fields[12]`).
- **`perf record` & `bpftrace`:** Both verified runnable without `sudo` for user-space probes (`perf record -e cycles:u`, `bpftrace -e 'BEGIN { ... }'`), strictly diagnostic-only (never inside timed RPS runs).
- **Bundle minification vs profiling:** Always pass `--no-minify` when capturing `--cpu-prof` or Bun `node:inspector` `Profiler` traces so symbol names remain intact, while keeping `--built` minified for clean throughput/bundle runs.
