export const REMOTE_TOOLCHAIN = Object.freeze({ node: '26.15.1', bun: '1.5.0', wrk: '4.2.0', oha: '1.17.0', pnpm: '12.30.1' });

export function setupScript(tool = REMOTE_TOOLCHAIN, { runtime = 'all', role = 'both' } = {}) {
  const installLoadTools = role !== 'server';
  const installBun = runtime === 'all' || runtime === 'bun';
  const loadToolsBlock = installLoadTools
    ? `if ! type -P wrk >/dev/null || ! wrk --version 2>&1 | grep -q ${tool.wrk}; then
  rm -rf /tmp/wrk && git clone --depth 1 --branch ${tool.wrk} https://github.com/wg/wrk.git /tmp/wrk
  make -C /tmp/wrk -j"$(nproc)" && sudo install /tmp/wrk/wrk /usr/local/bin/wrk
fi
if ! type -P oha >/dev/null || ! oha --version 2>&1 | grep -q ${tool.oha}; then
  arch="$(uname -m)"
  oha_asset="oha-linux-amd64"
  if [ "$arch" = "aarch64" ] || [ "$arch" = "arm64" ]; then oha_asset="oha-linux-arm64"; fi
  curl -fsSL "https://github.com/hatoo/oha/releases/download/v${tool.oha}/\${oha_asset}" -o /tmp/oha
  sudo install -m 0755 /tmp/oha /usr/local/bin/oha
  rm -f /tmp/oha
fi
`
    : '';
  const bunBlock = installBun
    ? `if ! type -P bun >/dev/null; then
  curl -fsSL https://bun.sh/install | bash -s "bun-v${tool.bun}"
  sudo ln -sf "$HOME/.bun/bin/bun" /usr/local/bin/bun
fi
`
    : '';
  const verifyParts = ['node --version'];
  if (installBun) verifyParts.push('bun --version');
  if (installLoadTools) verifyParts.push('printf \'%s\\n\' "${wrk_out%%$\'\\n\'*}"', 'oha --version');
  verifyParts.push('pnpm --version');

  return `#!/bin/bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
APT_OPTS=(-y -o DPkg::Lock::Timeout=180 -o Acquire::Retries=5)
apt_install() {
  sudo apt-get update "\${APT_OPTS[@]}" && sudo apt-get install "\${APT_OPTS[@]}" --fix-missing "$@"
}
if ! apt_install build-essential libssl-dev git unzip curl xz-utils util-linux; then
  sudo sed -i -E 's|https?://[a-z0-9-]+\\.ec2\\.archive\\.ubuntu\\.com/ubuntu/?|http://archive.ubuntu.com/ubuntu/|g' /etc/apt/sources.list /etc/apt/sources.list.d/*.list /etc/apt/sources.list.d/*.sources 2>/dev/null || true
  apt_install build-essential libssl-dev git unzip curl xz-utils util-linux
fi
if ! type -P aws >/dev/null; then
  arch="$(uname -m)"
  curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-\${arch}.zip" -o /tmp/awscliv2.zip
  unzip -q /tmp/awscliv2.zip -d /tmp/aws-install
  sudo /tmp/aws-install/aws/install
  rm -rf /tmp/awscliv2.zip /tmp/aws-install
fi
${loadToolsBlock}if ! type -P node >/dev/null || [ "$(node --version)" != "v${tool.node}" ]; then
  arch="$(uname -m)"
  node_arch="x64"
  if [ "$arch" = "aarch64" ] || [ "$arch" = "arm64" ]; then node_arch="arm64"; fi
  curl -fsSL "https://nodejs.org/dist/v${tool.node}/node-v${tool.node}-linux-\${node_arch}.tar.xz" | sudo tar -xJ -C /usr/local --strip-components=1
fi
${bunBlock}sudo npm install -g --allow-scripts=pnpm pnpm@${tool.pnpm}
${installLoadTools ? 'wrk_out="$(wrk -v 2>&1 || true)"\n' : ''}${verifyParts.join(' && ')}
`;
}

export function buildAndRunScript({ benchArgs, runId, s3Bucket, s3Region = 'ap-southeast-1', autoShutdown = true, smokeFirst = false }) {
  const s3Uri = s3Bucket && runId ? `s3://${s3Bucket}/runs/${runId}` : '';
  const smokeTarget = /(?:^|\s)--rt(?:=|\s+)bun(?:\s|$)/.test(benchArgs ?? '') ? 'nextrush-bun' : 'nextrush-node';

  const s3Block = s3Uri
    ? `
S3_URI="${s3Uri}"
S3_REGION="${s3Region}"
upload_progress() {
  type -P aws >/dev/null || return 0
  [ ! -f "$HOME/status.json" ] || aws s3 cp "$HOME/status.json" "$S3_URI/status.json" --region "$S3_REGION" --only-show-errors || true
  [ ! -f "$HOME/run.log" ] || aws s3 cp "$HOME/run.log" "$S3_URI/run.log" --region "$S3_REGION" --only-show-errors || true
}
upload_to_s3() {
  type -P aws >/dev/null || return 1
  local attempt
  for attempt in 1 2 3; do
    if (! [ -d "$HOME/nextrush/apps/benchmark/results" ] || aws s3 sync "$HOME/nextrush/apps/benchmark/results" "$S3_URI/results" --region "$S3_REGION" --only-show-errors) && \\
       aws s3 cp "$HOME/status.json" "$S3_URI/status.json" --region "$S3_REGION" --only-show-errors && \\
       ([ ! -f "$HOME/doctor.json" ] || aws s3 cp "$HOME/doctor.json" "$S3_URI/doctor.json" --region "$S3_REGION" --only-show-errors) && \\
       ([ ! -f "$HOME/run.log" ] || aws s3 cp "$HOME/run.log" "$S3_URI/run.log" --region "$S3_REGION" --only-show-errors); then
      return 0
    fi
    sleep $((attempt * 5))
  done
  return 1
}
`
    : '';

  const trapBlock = `
STARTED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
STAGE="setup"
write_status() {
  cat <<EOF > "$HOME/status.json"
{"runId":"${runId ?? 'unknown'}","status":"$1","stage":"$STAGE","exitCode":$2,"startedAt":"$STARTED_AT","updatedAt":"$(date -u +%Y-%m-%dT%H:%M:%SZ)","s3Uri":${s3Uri ? `"${s3Uri}"` : 'null'}}
EOF
}
write_status "running" 0
finalize() {
  local rc=$?
  local finished_at
  finished_at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  local state="completed"
  if [ "$rc" -ne 0 ]; then state="failed"; fi
  cat <<EOF > "$HOME/status.json"
{"runId":"${runId ?? 'unknown'}","status":"$state","stage":"$STAGE","exitCode":$rc,"startedAt":"$STARTED_AT","finishedAt":"$finished_at","s3Uri":${s3Uri ? `"${s3Uri}"` : 'null'}}
EOF
${
  s3Uri
    ? `  if upload_to_s3; then
    echo "Uploaded results to $S3_URI"
    ${autoShutdown ? 'sudo shutdown -h +1 >/dev/null 2>&1 || true' : ''}
  else
    echo "WARNING: S3 upload failed; keeping instance until TTL expiry for manual fetch."
  fi`
    : autoShutdown && runId
      ? '  sudo shutdown -h +1 >/dev/null 2>&1 || true'
      : ''
}
}
trap finalize EXIT INT TERM
`;

  return `#!/bin/bash
set -euo pipefail
${s3Block}${runId ? trapBlock : ''}
if [ -f "$HOME/setup.sh" ]; then
  bash "$HOME/setup.sh"
fi
STAGE="build"
${runId ? 'write_status "running" 0' : ''}
${s3Uri ? 'upload_progress' : ''}
cd "$HOME/nextrush"
pnpm install --frozen-lockfile
pnpm turbo run build --filter="!website"
STAGE="cooldown"
${runId ? 'write_status "running" 0' : ''}
${s3Uri ? 'upload_progress' : ''}
cd apps/benchmark
node --input-type=commonjs -e '
  const os = require("node:os");
  const deadline = Date.now() + 180000;
  (function waitQuiet() {
    const load = os.loadavg()[0];
    if (load <= 0.85 || Date.now() >= deadline) {
      console.log("Host load1m=" + load.toFixed(2));
      process.exit(0);
    }
    setTimeout(waitQuiet, 5000);
  })();
'
STAGE="doctor"
${runId ? 'write_status "running" 0' : ''}
${s3Uri ? 'upload_progress' : ''}
node scripts/doctor.js --json > "$HOME/doctor.json" || true
${
  s3Uri
    ? `aws s3 cp "$HOME/doctor.json" "$S3_URI/doctor.json" --region "$S3_REGION" --only-show-errors || (echo "ERROR: S3 write check failed for $S3_URI" && exit 1)`
    : ''
}
${
  smokeFirst
    ? `STAGE="smoke_gate"
${runId ? 'write_status "running" 0' : ''}
${s3Uri ? 'upload_progress' : ''}
echo "Running pre-flight smoke gate before full benchmark..."
rm -rf /tmp/nb-smoke && node scripts/run.js --frameworks ${smokeTarget} --scenario hello-world --duration 2s --runs 1 --connections 16 --no-pin --results-dir /tmp/nb-smoke --json
rm -rf /tmp/nb-smoke`
    : ''
}
STAGE="benchmark"
${runId ? 'write_status "running" 0' : ''}
${s3Uri ? 'upload_progress' : ''}
node scripts/run.js ${benchArgs}
`;
}

export function buildTwoMachineClientScript({ benchArgs, runId, serverHost, agentToken = '', s3Bucket, s3Region = 'ap-southeast-1', autoShutdown = true }) {
  const base = buildAndRunScript({ benchArgs, runId, s3Bucket, s3Region, autoShutdown, smokeFirst: false });
  const agentUrl = `http://${serverHost}:8081`;
  const safeRunId = String(runId ?? 'remote')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'remote';
  const waitSnippet = `STAGE="wait_server_agent"
${runId ? 'write_status "running" 0' : ''}
sudo loginctl enable-linger "$(id -un)" >/dev/null 2>&1 || true
export XDG_RUNTIME_DIR="/run/user/$(id -u)"
export DBUS_SESSION_BUS_ADDRESS="unix:path=$XDG_RUNTIME_DIR/bus"
for attempt in $(seq 1 180); do
  if curl -fsS ${agentToken ? `-H "x-nb-token: ${agentToken}" ` : ''}"${agentUrl}/health" >/dev/null 2>&1; then
    break
  fi
  if [ "$attempt" -eq 180 ]; then
    echo "ERROR: remote-server-agent at ${agentUrl} did not become ready within 15 minutes"
    exit 1
  fi
  sleep 5
done
STAGE="benchmark"`;

  const shutdownRemote = `  curl -fsS -X POST ${agentToken ? `-H "x-nb-token: ${agentToken}" ` : ''}"${agentUrl}/shutdown" >/dev/null 2>&1 || true`;
  const driverLaunch = `TARGET_HOST="${serverHost}" REMOTE_AGENT_URL="${agentUrl}" NB_AGENT_TOKEN="${agentToken}" `;
  const scopedRunner = `if type -P systemd-run >/dev/null 2>&1 && systemctl --user status >/dev/null 2>&1; then
  ${driverLaunch}systemd-run --user --scope --unit "nextrush-bench-${safeRunId}-driver-$$.scope" -p MemoryAccounting=yes node scripts/run.js ${benchArgs}
else
  ${driverLaunch}node scripts/run.js ${benchArgs}
fi`;

  return base
    .replace('STAGE="benchmark"', () => waitSnippet)
    .replace(`node scripts/run.js ${benchArgs}`, () => scopedRunner)
    .replace('local rc=$?\n', () => `local rc=$?\n${shutdownRemote}\n`);
}

export function buildTwoMachineServerScript({ agentToken = '', runtime = 'node', ttlMinutes = 180, autoShutdown = true } = {}) {
  const safeTtl = Math.max(15, Math.round(Number(ttlMinutes) || 180));
  return `#!/bin/bash
set -euo pipefail
${autoShutdown ? `sudo shutdown -h +${safeTtl} >/dev/null 2>&1 || true\n` : ''}finalize_server() {
  ${autoShutdown ? 'sudo shutdown -h +1 >/dev/null 2>&1 || true' : ':'}
}
trap finalize_server EXIT INT TERM
bash "$HOME/setup.sh"
sudo loginctl enable-linger "$(id -un)" >/dev/null 2>&1 || true
export XDG_RUNTIME_DIR="/run/user/$(id -u)"
export DBUS_SESSION_BUS_ADDRESS="unix:path=$XDG_RUNTIME_DIR/bus"
cd "$HOME/nextrush"
pnpm install --frozen-lockfile
pnpm turbo run build --filter="!website"
cd apps/benchmark
NB_AGENT_HOST="0.0.0.0" NB_AGENT_TOKEN="${agentToken}" NB_RUNTIME_LOCK="${runtime}" node scripts/remote-server-agent.js
`;
}
