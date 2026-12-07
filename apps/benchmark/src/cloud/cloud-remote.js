export const REMOTE_TOOLCHAIN = Object.freeze({ node: '26.12.1', bun: '1.4.5', wrk: '4.2.0', pnpm: '12.23.0' });

export function setupScript(tool = REMOTE_TOOLCHAIN) {
  return `#!/bin/bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
sudo apt-get update -y
sudo apt-get install -y build-essential libssl-dev git unzip curl xz-utils util-linux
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
sudo npm install -g pnpm@${tool.pnpm}
node --version && bun --version && wrk --version | head -1 && pnpm --version
`;
}

export function buildAndRunScript({ benchArgs, runId, s3Bucket, s3Region = 'ap-southeast-1', autoShutdown = true }) {
  const s3Uri = s3Bucket && runId ? `s3://${s3Bucket}/runs/${runId}` : '';
  const startedJson = JSON.stringify({
    runId: runId ?? 'unknown',
    status: 'running',
    startedAt: '__STARTED_AT__',
    s3Uri: s3Uri || null,
  });

  const s3Block = s3Uri
    ? `
S3_URI="${s3Uri}"
S3_REGION="${s3Region}"
upload_to_s3() {
  local attempt
  for attempt in 1 2 3; do
    if aws s3 sync "$HOME/nextrush/apps/benchmark/results" "$S3_URI/results" --region "$S3_REGION" --only-show-errors && \\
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
cat <<EOF > "$HOME/status.json"
${startedJson.replace('__STARTED_AT__', '$STARTED_AT')}
EOF
finalize() {
  local rc=$?
  local finished_at
  finished_at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  local state="completed"
  if [ "$rc" -ne 0 ]; then state="failed"; fi
  cat <<EOF > "$HOME/status.json"
{"runId":"${runId ?? 'unknown'}","status":"$state","exitCode":$rc,"startedAt":"$STARTED_AT","finishedAt":"$finished_at","s3Uri":${s3Uri ? `"${s3Uri}"` : 'null'}}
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
trap finalize EXIT
`;

  return `#!/bin/bash
set -euo pipefail
${s3Block}${runId ? trapBlock : ''}
cd "$HOME/nextrush"
pnpm install --frozen-lockfile
pnpm turbo run build --filter="nextrush-benchmark^..."
cd apps/benchmark
node scripts/doctor.js --json > "$HOME/doctor.json" || true
node scripts/run.js ${benchArgs}
`;
}
