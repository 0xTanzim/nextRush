export const REMOTE_TOOLCHAIN = Object.freeze({ node: '26.12.1', bun: '1.4.5', wrk: '4.2.0', pnpm: '12.23.0' });

export function setupScript(tool = REMOTE_TOOLCHAIN) {
  return `#!/bin/bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
sudo apt-get update -y
sudo apt-get install -y build-essential libssl-dev git unzip curl xz-utils util-linux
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

export function buildAndRunScript({ benchArgs }) {
  return `#!/bin/bash
set -euo pipefail
cd "$HOME/nextrush"
pnpm install --frozen-lockfile
pnpm turbo run build --filter="nextrush-benchmark^..."
cd apps/benchmark
node scripts/doctor.js --json > "$HOME/doctor.json" || true
node scripts/run.js ${benchArgs}
`;
}
