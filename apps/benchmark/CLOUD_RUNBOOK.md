# Cloud Benchmark Runbook (AWS EC2 + S3)

AX-first operational guide for running NextRush benchmarks on short-lived AWS EC2 instances via [`scripts/cloud-bench.js`](./scripts/cloud-bench.js).

## 1. Quick Workflow (Agent & Operator Golden Path)

1. **Discover the CLI contract:**
   ```bash
   pnpm --filter nextrush-benchmark bench:cloud -- --describe
   ```
2. **Smoke-test first (~6 min, ~$0.01 on `c7i.large`) before any multi-hour run:**
   ```bash
   pnpm --filter nextrush-benchmark bench:cloud up --instance-type c7i.large --region ap-southeast-1 --max-hours 1 --max-usd 1 --confirm --json
   pnpm --filter nextrush-benchmark bench:cloud start --run <runId> --bench-args="--frameworks nextrush-v4,hono --scenario hello-world --time 3s --runs 1 --connections 64 --no-pin" --json
   ```
3. **Wait for S3 or EC2 status, then fetch results:**
   ```bash
   pnpm --filter nextrush-benchmark bench:cloud status --run <runId> --json
   pnpm --filter nextrush-benchmark bench:cloud fetch --run <runId> --json
   pnpm --filter nextrush-benchmark bench:cloud down --run <runId> --json
   ```
4. **Clean up any expired VPCs/SGs left by auto-terminated runs:**
   ```bash
   pnpm --filter nextrush-benchmark bench:cloud sweep --json
   ```

## 2. Profile Duration & `--max-hours` Sizing

Always allow **at least 20 minutes** above `plan.estimate.totalMinutes` for remote `setup.sh` (`apt-get`, `wrk` compile, `node`, `bun`, `pnpm`), `pnpm install`, `turbo run build`, and `--publish` CPU cooldown:

| Profile (`--suite core --publish`) | Estimated Benchmark Time | Minimum `--max-hours` | Notes |
|---|---:|---:|---|
| Smoke (`--time 3s --runs 1 --connections 64 --no-pin`) | 0.4 min | `1` | Validates setup, S3 permissions, and runner end-to-end |
| `modern` | 97.5 min | `3` | Auto-runs `--smoke-first` gate before full sweep |
| `standard` | 145 min | `4` | Auto-runs `--smoke-first` gate before full sweep |
| `full` | 295.2 min | `6` | Requires >= 6h TTL; rejected fast with `E_CLOUD_TTL_TOO_SHORT` if `--max-hours` is too low |

`cloud-bench.js start` validates `--bench-args` locally with `run.js --plan --json` BEFORE uploading. When `estimatedMinutes > 10`, `--smoke-first` is enabled automatically so a 2-second live HTTP check (`nextrush-v4`) and S3 write probe run before multi-hour execution.

## 3. Built-In Guardrails & Resolved Pitfalls

Every failure mode below was observed on real EC2 runs and fixed in code:

| Failure Mode | Root Cause | Enforced Fix |
|---|---|---|
| Random SSH port 22 timeouts despite valid `checkip` | ISP CGNAT rotates exit IPs (`220..223`) per new TCP connection; Node `fetch()` reused a single pooled socket | `publicCidrs()` opens 12 non-keepalive (`agent: false`) probes across `checkip.amazonaws.com` & `api.ipify.org`, and `ensureSshReady()` / `status` auto-reconcile missing `/32` rules on the run Security Group |
| Silent `setup.sh` exits with zero S3 logs | `setup.sh` ran outside `run.sh`'s `EXIT` trap | `run.sh` installs `trap finalize EXIT INT TERM` BEFORE running `setup.sh`, uploading `status.json` + `run.log` at every milestone (`setup` -> `build` -> `cooldown` -> `doctor` -> `smoke_gate` -> `benchmark`) |
| `setup.sh` failing on last line (`exit 1`) | `wrk 4.2.0` prints version info and exits `1` on `-v` / `--version`; `set -euo pipefail` aborted | Capture `wrk_out="$(wrk -v 2>&1 \|\| true)"` with no early-close pipe (`SIGPIPE`) |
| `pnpm: command not found` or script blocked | `npm 11.x` (Node 26) blocks `pnpm` install scripts without `--allow-scripts=pnpm` | `setupScript()` installs `pnpm` with `sudo npm install -g --allow-scripts=pnpm pnpm@<ver>` |
| Ubuntu `apt-get` lock or regional EC2 mirror 503s | `unattended-upgrades` holds dpkg lock on boot; `*.ec2.archive.ubuntu.com` occasionally returns HTTP 503 | Pass `-o DPkg::Lock::Timeout=180 -o Acquire::Retries=5`, falling back to `http://archive.ubuntu.com/ubuntu/` on failure |
| `run.js --publish` failing immediately with `E_PUBLISH_HOST_LOAD` | `pnpm turbo run build` leaves 1-min load average > 1.0 | `run.sh` polls `os.loadavg()[0] <= 0.85` (up to 180s) before `run.js` |
| Cross-region S3 sync errors when running EC2 in `us-east-1` | Default S3 bucket lives in `ap-southeast-1` | `cloud-bench.js` defaults `s3Region` to `'ap-southeast-1'` when using `DEFAULT_S3_BUCKET` |

## 4. bare-EC2 vs Docker Trade-Off

Run directly on the EC2 host by default (`--network=host` is native kernel TCP with zero veth/bridge NAT overhead, keeping `--publish` measurements unskewed). If packaging into a Docker container in the future to skip `setup.sh`:
- Always run with `--network=host --pid=host` and zero CPU/memory cgroup throttling so all EC2 vCPUs and NIC queues remain available.
- Launch EC2 with `--metadata-options HttpTokens=required,HttpPutResponseHopLimit=2` so containers can still fetch IMDSv2 IAM credentials for S3 uploads.
