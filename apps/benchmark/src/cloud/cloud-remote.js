export const REMOTE_TOOLCHAIN = Object.freeze({ node: '26.12.1', bun: '1.4.5', wrk: '4.2.0', pnpm: '12.23.0' });

export function setupScript(tool = REMOTE_TOOLCHAIN) {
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
if ! type -P wrk >/dev/null || ! wrk --version 2>&1 | grep -q ${tool.wrk}; then
  rm -rf /tmp/wrk && git clone --depth 1 --branch ${tool.wrk} https://github.com/wg/wrk.git /tmp/wrk
  make -C /tmp/wrk -j"$(nproc)" && sudo install /tmp/wrk/wrk /usr/local/bin/wrk
fi
if ! type -P node >/dev/null || [ "$(node --version)" != "v${tool.node}" ]; then
  curl -fsSL https://nodejs.org/dist/v${tool.node}/node-v${tool.node}-linux-x64.tar.xz | sudo tar -xJ -C /usr/local --strip-components=1
fi
if ! type -P bun >/dev/null; then
  curl -fsSL https://bun.sh/install | bash -s "bun-v${tool.bun}"
  sudo ln -sf "$HOME/.bun/bin/bun" /usr/local/bin/bun
fi
sudo npm install -g --allow-scripts=pnpm pnpm@${tool.pnpm}
wrk_out="$(wrk -v 2>&1 || true)"
node --version && bun --version && printf '%s\n' "\${wrk_out%%$'\\n'*}" && pnpm --version
`;
}

export function buildAndRunScript({ benchArgs, runId, s3Bucket, s3Region = 'ap-southeast-1', autoShutdown = true, smokeFirst = false }) {
  const s3Uri = s3Bucket && runId ? `s3://${s3Bucket}/runs/${runId}` : '';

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
pnpm turbo run build --filter="nextrush-benchmark^..."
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
rm -rf /tmp/nb-smoke && node scripts/run.js --frameworks nextrush-v4 --scenario hello-world --time 2s --runs 1 --connections 16 --no-pin --results-dir /tmp/nb-smoke --json
rm -rf /tmp/nb-smoke`
    : ''
}
STAGE="benchmark"
${runId ? 'write_status "running" 0' : ''}
${s3Uri ? 'upload_progress' : ''}
node scripts/run.js ${benchArgs}
`;
}
