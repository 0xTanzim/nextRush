# NextRush Performance Engineering — Tools Preference & Inventory

Canonical reference of installed performance, tracing, HTTP load-testing, managed-runtime profiling, and binary inspection tools on the Fedora Linux workstation (`x86_64`, Fedora 44, kernel `7.3.9-200.fc44.x86_64`, Intel Core `i5-8300H` Coffee Lake, 4C/8T, 1 socket, 1 NUMA node `0-7`).

- **Inventory verified:** `2026-12-20` (runtimes: `node 26.15.1`, `bun 1.5.0`, `deno 2.9.9`, workspace `workerd 2026-12-17`).
- **Topology & caches:** SMT sibling pairs `0,4` · `1,5` · `2,6` · `3,7`; L1d `32 KiB`/core, L1i `32 KiB`/core, L2 `256 KiB`/core, L3 `8192 KiB` shared.
- **Active host settings (unchanged):** `scaling_driver=intel_pstate`, `scaling_governor=powersave`, `energy_performance_preference=balance_performance`, `no_turbo=0`, `tuned-adm=balanced`, `thp=madvise`, `perf_event_paranoid=2`, `perf_event_mlock_kb=516`, `kptr_restrict=0`, `unprivileged_bpf_disabled=2`, `ulimit -n=524288`, `somaxconn=4096`, `ip_local_port_range=32768-60999`, `tcp_tw_reuse=2`, `intel_rapl=unreadable (non-root)`.

## Installed Tool Inventory & Verified Commands

### CPU Profiling, Flamegraphs & Benchmarking
- **`@platformatic/flame`** (`1.7.0`, workspace `apps/benchmark/node_modules/.bin/flame`) — Node 26 CPU/heap `.pb` profiling via `SIGUSR2` + LLM-readable markdown call trees (`pprof-to-md`), replacing unmaintained `Clinic.js`.
- **`samply`** (`0.13.1`, `~/.cargo/bin/samply`) — Native Rust/C++/JIT flamegraph capture via the Firefox Profiler format.
- **`inferno`** (`0.12.8`, `~/.cargo/bin/inferno-*`) — Rust FlameGraph suite (`inferno-collapse-perf`, `inferno-flamegraph`, `inferno-diff-folded`). Converts `perf script` + Node `--perf-prof` / `--perf-basic-prof` stacks into agent-readable folded stacks, diff stacks, and SVGs without a browser.
- **`hotspot`** (`hotspot-1.5.1-8.fc44`, binary reports `1.5.80`, `/usr/bin/hotspot`) — Desktop Qt GUI viewer for `perf.data` call graphs and source/asm inspection (interactive human review; CLI loops use `inferno`).
- **`perf`** (`7.3.9-200.fc44.x86_64`, `/usr/bin/perf`) — PMU counters (`cycles:u`, `instructions:u`, `L1-icache-load-misses:u`, `cpu-migrations:u`) + **`perf inject -j / --jit`** verified present (correlates Node `--perf-prof` `jit-<pid>.dump` into `perf.data` for `inferno-collapse-perf`). Under `perf_event_paranoid = 2` on kernel `7.3.9`, unprivileged user-space `:u` **`perf stat`** counting works without `sudo`, **whereas `perf record` sampling (even `-e cycles:u`) is blocked** unless `perf_event_paranoid <= 1` or `CAP_PERFMON` is granted; kernel-space, `msr/*`, and `power/energy-*` events also remain restricted. `src/exec/perf-capabilities.js` probes `perf stat` and `perf record` independently via live dry-run execution.
- **`mitata`** (`1.0.34`, exact pinned in `apps/benchmark/package.json` `devDependencies`) — Diagnostic-only (`DIAGNOSTIC_ONLY`) nanosecond-resolution JS/TS microbenchmark runner for router, dispatch, middleware, serialization, and validation hotspots (never substituted for wire-level HTTP verdicts).
  - **Verified Coffee Lake TMA Level-1 `:u` events (no `sudo`):** `cpu_clk_unhalted.thread:u`, `uops_issued.any:u`, `uops_retired.retire_slots:u`, `idq_uops_not_delivered.core:u`, `int_misc.recovery_cycles:u`.
  - **Verified frontend/memory `:u` events (no `sudo`):** `itlb-load-misses:u`, `cycle_activity.stalls_l3_miss:u`, `frontend_retired.l1i_miss:u`, `frontend_retired.dsb_miss:u`.
  - **Verified `<not supported>` on `i5-8300H`:** Ice Lake+ `topdown-total-slots:u`, `topdown-recovery-bubbles:u`, and `int_misc.recovery_cycles_any:u`.
- **`hyperfine`** (`1.20.0`, `/usr/bin/hyperfine`) — CLI startup, cold-start (`pnpm --filter nextrush-benchmark bench:startup`), and multi-run statistical wall-clock comparison with warmup and outlier detection.
- **5-Layer X-Ray & Loop Suites** — Sequential isolated diagnostics via `pnpm --filter nextrush-benchmark bench:xray`, `pnpm --filter nextrush-benchmark bench:xray:diff`, `pnpm --filter nextrush-benchmark bench:loop`, `pnpm --filter nextrush-benchmark bench:gc`, and `pnpm --filter nextrush-benchmark bench:rate-sweep`. Legacy `Clinic.js` and `autocannon` are removed/banned.

### Managed-Runtime Built-In Profilers (Primary Tools for NextRush JS/TS)
- **Node `v26.15.1` (V8):** `--perf-basic-prof`, `--perf-prof`, `--perf-prof-unwinding-info`, `--interpreted-frames-native-stack`, `--cpu-prof`, `--heap-prof`, `--trace-opt`, `--trace-deopt`, `--trace-deopt-verbose`, `--trace-turbo*`, `--log-ic`, `--trace-gc-nvp`, `--print-bytecode`.
- **Bun `1.5.0` (JSC):** `--cpu-prof`, `--cpu-prof-md` (LLM/CLI markdown output), `--heap-prof`, `--heap-prof-md`.
- **Deno `2.9.9` (V8):** `DENO_V8_FLAGS` / `--v8-flags` (requires adding `apps/benchmark/catalog/servers/deno/` to wire into `xray.mjs`).
- **Cloudflare `workerd`** (`2026-12-17`, workspace `apps/benchmark/node_modules/.bin/workerd`) — Local edge runtime verification.

### Kernel & System Tracing
- **`bpftrace`** (`v0.24.2`, `/usr/bin/bpftrace`) — eBPF uprobes/tracepoints (`unprivileged_bpf_disabled=2`; kernel probes require `CAP_BPF`/`CAP_PERFMON` or `sudo`).
- **`bpftool`** (`v7.6.0`, `libbpf v1.6`, `features: llvm, skeletons`, `/usr/bin/bpftool`) — Inspect/verify BPF programs, maps, links, and BTF (`bpftool prog list` requires `sudo`/`CAP_BPF` under `unprivileged_bpf_disabled=2`).
- **`trace-cmd`** (`3.3.1-5.fc44`, `libtracefs-1.8.1-4.fc44`, `/usr/bin/trace-cmd`) — CLI `ftrace` recorder/reporter for kernel scheduler and IRQ wake-up latency diagnosis (requires `sudo`/tracefs access; diagnostic only).
- **`bcc-tools`** (`0.35.0`, `/usr/share/bcc/tools/`) — Ready-made BPF tracers verified present: `runqlat`, `runqlen`, `offcputime`, `opensnoop`, `execsnoop`, `memleak`, `cachestat`, `biolatency`, `tcp*`, `sock*`, `profile`, `stackcount`.
- **`strace`** (`7.3`, `/usr/bin/strace`) — Syscall trace & summary (`-c`, `-f`, `-e trace=network,file`) for startup file-open storms, `futex` contention, and socket calls. *(Adds high overhead; diagnostic only, never inside timed throughput runs.)*

### Memory Profiling & Process Views
- **`heaptrack`** / **`heaptrack_print`** (`1.5.0`, `/usr/bin/`) — Native heap allocation flamegraphs / RSS attribution and CLI text summaries.
- **`valgrind`** (`valgrind-3.27.1`, `/usr/bin/valgrind`) — Callgrind/Cachegrind/Massif offline analysis (non-JIT / C++ runtime inspection).
- **`smem`** (`smem-1.5-19.fc44`, `/usr/bin/smem`), **`pmap`** & **`vmstat`** (`procps-ng 4.0.6`, `/usr/bin/`), `/proc/<pid>/{maps,smaps,smaps_rollup}` — RSS/PSS/USS and virtual-memory mapping inspection.

### HTTP Benchmarking (Installed Binary vs Active Harness Driver)
- **`wrk`** (`4.2.0`, `/usr/local/bin/wrk`) — **Active driver** (`src/drivers/wrk.js`, publishable default). HTTP/1.1 throughput & latency benchmarking (`dev-check wire`, Lua POST scripts).
- **`wrk2`** (`wrk 4.0.0 [epoll]`, `/usr/local/bin/wrk2`) — **Active optional driver (`src/drivers/wrk2.js`, `publishable: false` open-loop cross-check)**. Constant-throughput HTTP/1.1 load testing without coordinated omission (`±1ms` sleep granularity caveat).
- **`oha`** (`1.17.0`, `~/.cargo/bin/oha`) — **Active driver** (`src/drivers/oha.js`, publishable open-loop + closed-loop). HTTP load generator with `--stats-success-breakdown` exact goodput histograms and coordinated-omission awareness.
- **`bombardier`** (`v1.2.6`, `~/go/bin/bombardier`, Go `fasthttp`) — **Installed binary / optional non-publishable diagnostic cross-check** (`src/drivers/bombardier.js`, `publishable: false`; `fasthttp` differs from standard `net/http` Host-header and connection handling).
- **`vegeta`** (`v12.13.0`, `/usr/local/bin/vegeta`) — **Installed binary only (driver deferred)**; manual ad-hoc rate-controlled HTTP cross-check.
- **`k6`** (`v2.4.0`, `/usr/bin/k6`) — **Installed binary only — harness driver RETIRED** (replaced by `wrk2` + `oha` in `src/drivers/index.js`).
- **`nghttp2`** (`1.68.0`, `h2load`, `nghttp` under `/usr/bin/`) — **Installed binary (driver scheduled for Stage 2 Wave B4)**; HTTP/2 multiplex load testing & frame inspection.

### System Monitoring & Power/Frequency Controls
- **`sysstat`** (`12.7.9`, `pidstat`, `iostat`, `mpstat`, `sar` under `/usr/bin/`) — Per-process CPU/context-switch/page-fault monitoring and core utilization breakdown.
- **`kernel-tools`** (`7.3.9`, `cpupower`, `turbostat` under `/usr/bin/`; `turbostat 2026.09.28`) — Inspect/pin CPU governor (`powersave` vs `performance`) and monitor Intel Turbo/throttling during multi-run sweeps.
- **`tuned-adm`** (`tuned-2.29.0-1.fc44`, `/usr/bin/tuned-adm`), **`sensors`** (`3.6.0`, `/usr/bin/sensors`), **`btop`** (`1.4.7`, `/usr/bin/btop`), **`htop`** (`3.4.1`, `/usr/bin/htop`) — Active tuning profile, thermal monitoring, and live host view.

### Network Analysis
- **`iperf3`** (`3.22`, `/usr/bin/iperf3`) — Loopback / NIC baseline saturation check.
- **`tcpdump`** (`4.99.6`, `/usr/bin/tcpdump`) & **`wireshark-cli`** (`tshark` `4.6.10`, `/usr/bin/tshark`) — Packet framing, HTTP/1.1 keep-alive reuse, TCP `NODELAY`/FIN/RST inspection.
- **`iproute2`** (`6.17.0`, `ss`, `nstat`, `tc` [with `libbpf 1.6.3`] under `/usr/bin/`) & **`ethtool`** (`7.2`, `/usr/bin/ethtool`) — Socket states, kernel network counters, NIC capabilities, and `tc netem` fault/latency shaping.

### Native Debugging & Binary Analysis
- **`gdb`** (`18.1-1.fc44`, `/usr/bin/gdb`), **`clang`** (`22.1.8`, `/usr/bin/clang`), **`elfutils`** (`readelf`, `eu-addr2line` `0.197`), **`binutils`** (`objdump` `2.46.1`, `nm`, `addr2line` `2.46.1-1.fc44`), **`pahole`** (`v1.32`, `/usr/bin/pahole`), `dwarves` / `libdwarves1`.

### Process, Resource & Data Processing
- **`lsof`** (`4.98.0`, `/usr/bin/lsof`), **`numactl`** (`2.0.19`, `/usr/bin/numactl`), **`numastat`**, **`hwloc`** (`2.16.0`, `/usr/bin/lstopo-no-graphics`, `/usr/bin/hwloc-ls` — exact cache/SMT/PCI topology output; GUI `lstopo` not installed).
- **`jq`** (`1.8.1`, `/usr/bin/jq`), **`sqlite3`** (`3.51.2`, `/usr/bin/sqlite3`), **`dot`** (`graphviz 14.1.4`, `/usr/bin/dot`).
- **`python3`** (`3.14.11`, `/usr/bin/python3`) with **`pandas 3.0.1`**, **`numpy 2.4.2`**, **`pyyaml 6.0.3`**.
- **Supporting packages:** `pcp-conf`, `pcp-libs`, `pcp-selinux-import` (`7.2.3`; `pmrep` not in PATH; check `pcp` subcommands if needed).

### Verified Absent / Deferred (`2026-12-20`)
- **All Tier 1 + optional Tier 2 tracing/GUI tools installed and verified live** (`inferno`, `hwloc`, `bpftool`, `hotspot`, `trace-cmd`). Session-only `perf_event_paranoid`/`cpupower`/`no_turbo` toggles verified live and reverted to safe defaults (`2` / `powersave` / `0`).
- **Absent / deferred (install only if a concrete bottleneck triggers it):** `toplev.py` / `ocperf.py` (`pmu-tools`, optional TMA L2/L3), `ltrace`, `llvm-symbolizer`, `llvm-mca`, `llvm-objdump`, `llc`, `sysprof`, `uftrace`, `rr`, `bloaty`, `duckdb`, `yq`, `pprof`, `speedscope`, `gnuplot`, `hey`, `ghz`, `fortio`, `tcpkali`, `sockperf`, `netperf`, `powertop`, `s-tui`, `vtune`, `pcm`, `likwid-perfctr`, `mlc`.

---

## Operating Rules for Benchmarking & Profiling

1. **Discover before running:** Verify exact binary name, path, and permissions before invoking; do not reinstall tools already present. Confirm any unverified flag in the current session (`--help`) before use, and bound every call with a timeout — expiry means "no result", never "no difference".
2. **Choose tool by question:** Use `hyperfine`/`perf stat` (incl. Coffee Lake TMA L1 & `L1i`/`DSB`/`iTLB`) for cold start and pipeline bottlenecks, `wrk`/`wrk2`/`oha`/`vegeta`/`h2load` for HTTP throughput & tail latency, `pidstat`/`strace` for syscalls/scheduler stalls, and runtime profilers (Node `--cpu-prof`/`--perf-prof`/`--log-ic`/`--trace-deopt`, Bun `--cpu-prof-md`) for JS/TS attribution.
3. **Sequential 5-Layer Isolation:** Never run `--trace-gc`, `strace`, `perf`, or CPU profilers during headline throughput/latency passes. Use `pnpm --filter nextrush-benchmark bench:xray` for sequential isolated passes and keep warmup `>=15s`, steady-state `>=30s` (`SMOKE_ONLY` if shorter).
4. **Full provenance & reproducibility:** Always record exact command, tool version, runtime version (`node -v`, `bun -v`, `deno -V`), CPU governor (`powersave` vs `performance`), dynamic quietest-core pinning (`selectQuietestDisjointPins()`, keeping server on the least-busy physical core and client on separate physical cores), normalized load (`load / logicalCpus <= 0.35`), raw metrics, and limitations (`perf_event_paranoid`, Turbo Boost throttling, container/VM counters).
   - **Developer laptop (`--mode dev`, default):** Runs alongside normal IDE/browser/docs activity — uses quietest-core selection, `0.60x` `oha` auto-pacing, interleaved `dev-check inproc` rounds, and reports sibling noise as non-blocking warnings (`perf-loop.mjs` for paired A/B comparisons).
   - **Release gate / CI (`--mode ci --strict`):** Enforces strict non-blocking invalidation on stale `dist/`, saturated client (`>= 70%`), and HT-sibling contention (`>= 15%`).
5. **Version checks are not capability proof:** Only claim PMU, eBPF, or flamegraph profiling worked if the actual probe succeeded in the current session.
6. **Hardcore verification standard:** Follow [`agent-evidence-and-tooling-guideline.md`](./agent-evidence-and-tooling-guideline.md) (`G0 -> G5` gate chain, randomized interleaved pairs, bootstrap CI, loadgen `< 70%` CPU, and mechanical controls) for every performance investigation and claim.

## Empirically Verified Tool Traps (Fedora Workstation, `i5-8300H`)

- **`perf stat`:** Outputs CSV (`-x ,`) on **`stderr`**, not `stdout`. Requires `:u` user-space suffix under `perf_event_paranoid = 2` (`Task/process -p <pid>` verified working cleanly on active Node/Bun/Deno processes at `100.00%` mux scaling). On Coffee Lake, group the 5 TMA L1 events (`-e '{...}'`) or split into 2 passes — ungrouped 5-event runs multiplex at ~78–82%.
- **`inferno` (`0.12.8`):** `inferno-collapse-perf`, `inferno-flamegraph`, and `inferno-diff-folded` do **not** support `--version` (it exits with `unexpected argument '--version' found`). Use `--help` or a live stdin probe.
- **`oha`:** Requires explicit duration unit (`-z 3s`); combine `-q <rate>` + `--worker-threads 2` + `--stats-success-breakdown` + `--output-format json` with `taskset -c 1,2` disjoint from the server (`-c 3,7`).
- **Process `/proc` CPU:** Read `/proc/<pid>/stat` (it already counts every thread, including exited ones; summing `task/*/stat` would drop exited threads), parsing strictly after `lastIndexOf(')') + 2` (`utime = fields[11]`, `stime = fields[12]`).
- **`perf record` & `bpftrace`:** Under `perf_event_paranoid = 2` on kernel `7.3.9`, `perf stat` `:u` counting works without `sudo`, whereas `perf record` sampling is governed by the live probe in `src/exec/perf-capabilities.js` (may be blocked unless `CAP_PERFMON` is granted or an operator runs an explicitly approved session-only diagnostic command). Never add persistent `sudoers.d` or `sysctl.d` overrides. `bpftrace` kernel/eBPF probes require `sudo`/`CAP_BPF` while `unprivileged_bpf_disabled = 2`. Strictly diagnostic-only (never inside timed RPS runs).
- **Bundle minification vs profiling:** Always pass `--no-minify` when capturing `--cpu-prof`, `--perf-prof`, or Bun `node:inspector` `Profiler` traces so symbol names remain intact, while keeping `--built` minified for clean throughput/bundle runs.
