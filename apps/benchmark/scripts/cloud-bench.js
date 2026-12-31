#!/usr/bin/env node

import { randomBytes } from 'node:crypto';
import { execFile, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { get as httpsGet } from 'node:https';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { FRAMEWORKS } from '../catalog/frameworks.js';
import { runtimeOf } from '../src/exec/runtimes.js';
import { parseArgsOrExit } from '../src/core/args.js';
import { CliError, UsageError, exitWithError } from '../src/core/cli-error.js';
import { bringUp, findExpiredRuns, tearDown } from '../src/cloud/cloud-lifecycle.js';
import { buildCloudPlan, parsePricePerHour } from '../src/cloud/cloud-plan.js';
import { buildAndRunScript, buildTwoMachineClientScript, buildTwoMachineServerScript, setupScript } from '../src/cloud/cloud-remote.js';
import { EXIT } from '../src/core/exit-codes.js';
import { REPO_ROOT, ROOT_DIR } from '../src/core/paths.js';

const run = promisify(execFile);
const COMMANDS = ['plan', 'up', 'start', 'status', 'fetch', 'down', 'sweep'];
const FLAGS = {
  values: ['profile', 'region', 'instance-type', 'runtime', 'max-hours', 'max-usd', 'price-per-hour', 'ssh-cidr', 'run', 'bench-args', 's3-bucket', 's3-region', 'iam-profile'],
  booleans: ['confirm', 'json', 'help', 'describe', 'no-s3', 'no-auto-shutdown', 'smoke-first', 'no-smoke-first', 'two-machine'],
};
const HELP = `Usage: node scripts/cloud-bench.js <command> [flags]

Runs the benchmark on a short-lived AWS instance so the host is quiet and every resource has an owner and an expiry.

  plan     print what would be created and its worst-case cost; creates nothing
  up       create the network and instance (requires --confirm)
  start    validate bench args + TTL, upload this commit, install tools, smoke-gate, and run benchmark
  status   instance state, live tail, and S3 fallback after termination
  fetch    copy the remote results into results/cloud-<run>/ (EC2 or S3)
  down     terminate the instance and delete everything tagged with the run
  sweep    tear down every run whose expiry tag has passed

Flags: --profile <aws profile> --region <r> --instance-type <t> --runtime <node|bun> --max-hours <h> (default 3)
       --max-usd <usd> (default 10, ceiling 50) --run <id> --bench-args "<run.js flags>"
       --s3-bucket <bucket> --s3-region <r> --iam-profile <name> --no-s3 --no-auto-shutdown
       --two-machine --smoke-first --no-smoke-first --confirm --describe --json
Every resource is tagged nextrush-bench:run and nextrush-bench:expires; the instance powers off at expiry.
`;

function describeCloudSchema() {
  return {
    schema: 'nextrush-benchmark-cloud-cli/v1',
    commands: COMMANDS,
    defaults: {
      profile: 'nextrush-dev',
      region: 'ap-southeast-1',
      instanceType: 'c5.xlarge',
      runtime: 'node',
      maxHours: 3,
      maxUsd: 10,
      maxUsdCeiling: 50,
      s3Bucket: DEFAULT_S3_BUCKET,
      s3Region: 'ap-southeast-1',
      iamInstanceProfile: 'nextrush-bench-s3-uploader',
      autoShutdown: true,
      twoMachine: false,
      smokeFirstWhenMinutesOver: 10,
    },
    flags: FLAGS,
    s3Layout: {
      prefix: 'runs/<runId>',
      artifacts: ['status.json', 'doctor.json', 'run.log', 'results/**'],
    },
    errorCodes: {
      E_CLOUD_RUN: 'Missing --run <id>',
      E_CLOUD_CONFIRM: '`up` requires explicit --confirm',
      E_CLOUD_NO_INSTANCE: 'No active EC2 instance for run id (check S3 fallback)',
      E_CLOUD_BENCH_ARGS: 'Invalid --bench-args rejected locally by `run.js --plan`',
      E_CLOUD_RUNTIME_MISMATCH: 'Target frameworks in --bench-args do not match the instance runtime lock (Node and Bun must run on separate instances)',
      E_CLOUD_TTL_TOO_SHORT: 'Benchmark estimated duration + 20m setup buffer exceeds remaining instance TTL',
      E_CLOUD_SSH_TIMEOUT: 'Port 22 unreachable even after CGNAT IP reconciliation',
      E_CLOUD_BUNDLE: 'Local git clone or tar bundle creation failed',
      E_CLOUD_UPLOAD: 'scp upload to instance failed',
      E_CLOUD_START: 'Remote `run.sh` launch failed or status.json missing',
      E_CLOUD_FETCH: 'Both EC2 scp and S3 sync failed',
    },
    exitCodes: EXIT,
  };
}

const argv = process.argv.slice(2);
const command = argv.find((a, i) => COMMANDS.includes(a) && !(argv[i - 1] ?? '').startsWith('--'));
const args = parseArgsOrExit(FLAGS, command ? argv.filter((a, i) => !(a === command && i === argv.indexOf(command))) : argv);
const json = args.json === true;

const profile = args.profile ?? process.env.AWS_PROFILE ?? 'nextrush-dev';
const region = args.region ?? 'ap-southeast-1';
const instanceType = args['instance-type'] ?? 'c5.xlarge';
const runtime = args.runtime ?? 'node';
const maxHours = Number(args['max-hours'] ?? 3);
const maxUsd = Number(args['max-usd'] ?? 10);
const DEFAULT_S3_BUCKET = 'nextrush-bench-834296118359-ap-southeast-1';
const s3Bucket = args['no-s3'] === true ? null : (args['s3-bucket'] ?? process.env.NEXTRUSH_BENCH_S3_BUCKET ?? DEFAULT_S3_BUCKET);
const s3Region = args['s3-region'] ?? (s3Bucket === DEFAULT_S3_BUCKET ? 'ap-southeast-1' : region);
const iamInstanceProfile = s3Bucket ? (args['iam-profile'] ?? 'nextrush-bench-s3-uploader') : undefined;
const autoShutdown = args['no-auto-shutdown'] !== true;

async function awsJson(callArgs, { region: callRegion = region } = {}) {
  const { stdout } = await run('aws', [...callArgs, '--output', 'json', '--region', callRegion, '--profile', profile], {
    maxBuffer: 32 * 1024 * 1024,
  });
  return stdout.trim() ? JSON.parse(stdout) : '';
}

const keyPath = (runId) => join(homedir(), '.nextrush-bench', `${runId}.pem`);
function writeKey(material, runId) {
  mkdirSync(join(homedir(), '.nextrush-bench'), { recursive: true, mode: 0o700 });
  writeFileSync(keyPath(runId), material, { mode: 0o600 });
  chmodSync(keyPath(runId), 0o600);
}

async function lookupPrice() {
  if (args['price-per-hour']) return Number(args['price-per-hour']);
  const { stdout } = await run('aws', [
    'pricing', 'get-products', '--region', 'us-east-1', '--profile', profile, '--service-code', 'AmazonEC2', '--output', 'json',
    '--filters',
    `Type=TERM_MATCH,Field=instanceType,Value=${instanceType}`, `Type=TERM_MATCH,Field=regionCode,Value=${region}`,
    'Type=TERM_MATCH,Field=operatingSystem,Value=Linux', 'Type=TERM_MATCH,Field=tenancy,Value=Shared',
    'Type=TERM_MATCH,Field=preInstalledSw,Value=NA', 'Type=TERM_MATCH,Field=capacitystatus,Value=Used',
  ]).catch(() => ({ stdout: '{}' }));
  return parsePricePerHour(JSON.parse(stdout).PriceList);
}

function fetchPublicIp(url) {
  return new Promise((resolveIp) => {
    const req = httpsGet(url, { agent: false, timeout: 5000 }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        resolveIp(null);
        return;
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('end', () => resolveIp(body.trim() || null));
    });
    req.on('timeout', () => {
      req.destroy();
      resolveIp(null);
    });
    req.on('error', () => resolveIp(null));
  });
}

async function publicCidrs() {
  if (args['ssh-cidr']) return String(args['ssh-cidr']).split(',').map((c) => c.trim());
  const urls = ['https://checkip.amazonaws.com', 'https://api.ipify.org'];
  const ips = await Promise.all(Array.from({ length: 12 }, (_, i) => fetchPublicIp(urls[i % urls.length])));
  const seen = new Set();
  for (const ip of ips) {
    if (ip && /^(\d{1,3}\.){3}\d{1,3}$/.test(ip)) seen.add(`${ip}/32`);
    if (seen.size >= 8) break;
  }
  return [...seen];
}

const stamp = () => `${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}-${randomBytes(2).toString('hex')}`;
const requireRun = () => {
  if (typeof args.run !== 'string') {
    throw new UsageError(`${command} needs --run <id>`, { code: 'E_CLOUD_RUN', fix: 'Use the run id printed by `up`.' });
  }
  return args.run;
};

const SSH_OPTIONS = ['-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=8', '-o', 'BatchMode=yes', '-o', 'ServerAliveInterval=30'];
const sshBase = (ip, runId) => ['-i', keyPath(runId), ...SSH_OPTIONS, `ubuntu@${ip}`];
const sshRun = (ip, runId, remote, options = {}) =>
  spawnSync('ssh', [...sshBase(ip, runId), remote], { encoding: 'utf8', stdio: options.inherit ? 'inherit' : 'pipe' });

async function instancesOf(runId) {
  const data = await awsJson([
    'ec2', 'describe-instances', '--filters', `Name=tag:nextrush-bench:run,Values=${runId}`,
    'Name=instance-state-name,Values=pending,running,stopping,stopped',
  ]);
  const list = (data.Reservations ?? []).flatMap((r) => r.Instances ?? []);
  if (list.length === 0) throw new CliError({ code: 'E_CLOUD_NO_INSTANCE', message: `no live instance for run ${runId}`, fix: 'Run `up` first, or check `down` already ran.', exitCode: EXIT.FAILURE });
  return list.map((instance) => {
    const tags = Object.fromEntries((instance.Tags ?? []).map((t) => [t.Key, t.Value]));
    return {
      id: instance.InstanceId,
      ip: instance.PublicIpAddress,
      privateIp: instance.PrivateIpAddress ?? null,
      state: instance.State.Name,
      launchedAt: instance.LaunchTime,
      expires: tags['nextrush-bench:expires'],
      role: tags['nextrush-bench:role'] ?? null,
      runtime: tags['nextrush-bench:runtime'] ?? 'node',
      sgId: instance.SecurityGroups?.[0]?.GroupId ?? null,
    };
  });
}

function resolveFleetRoles(fleet) {
  if (fleet.length === 1) return { server: fleet[0], client: null, driver: fleet[0] };
  const server = fleet.find((n) => n.role === 'server') ?? fleet[0];
  const client = fleet.find((n) => n.role === 'client') ?? fleet.find((n) => n.id !== server.id) ?? null;
  return { server, client, driver: client ?? server };
}

async function driverOf(runId) {
  return resolveFleetRoles(await instancesOf(runId)).driver;
}

async function reconcileSshCidrs(sgId) {
  if (!sgId) return [];
  const sgData = await awsJson(['ec2', 'describe-security-groups', '--group-ids', sgId]).catch(() => null);
  const existing = new Set((sgData?.SecurityGroups?.[0]?.IpPermissions ?? []).flatMap((p) => (p.IpRanges ?? []).map((r) => r.CidrIp)));
  const current = await publicCidrs();
  const added = [];
  for (const cidr of current) {
    if (existing.size >= 8) break;
    if (!existing.has(cidr)) {
      await awsJson(['ec2', 'authorize-security-group-ingress', '--group-id', sgId, '--protocol', 'tcp', '--port', '22', '--cidr', cidr]).catch(() => {});
      existing.add(cidr);
      added.push(cidr);
    }
  }
  return added;
}

async function ensureSshReady(instance, runId) {
  let lastErr = '';
  let healed = false;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const probe = spawnSync('ssh', ['-i', keyPath(runId), '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=4', '-o', 'BatchMode=yes', `ubuntu@${instance.ip}`, 'true'], { encoding: 'utf8', stdio: 'pipe' });
    if (probe.status === 0) return;
    lastErr = (probe.stderr || `ssh exited with ${probe.status}`).trim();
    if (attempt === 1 && !healed) {
      healed = true;
      await reconcileSshCidrs(instance.sgId);
    }
    if (attempt < 5) await new Promise((r) => setTimeout(r, 3000));
  }
  throw new CliError({
    code: 'E_CLOUD_SSH_TIMEOUT',
    message: `SSH unreachable on ${instance.ip}:22 (${lastErr})`,
    fix: `Check local firewall/ISP for outbound TCP 22, verify security group allows your current IP, or tear down with: down --run ${runId}`,
    exitCode: EXIT.ENVIRONMENT,
  });
}

function print(value, human) {
  process.stdout.write(json ? `${JSON.stringify(value)}\n` : `${human}\n`);
}

async function main() {
  if (args.describe === true) {
    process.stdout.write(`${JSON.stringify(describeCloudSchema())}\n`);
    return EXIT.PASS;
  }
  if (args.help === true || !command) {
    process.stdout.write(HELP);
    return command ? EXIT.PASS : EXIT.USAGE;
  }

  if (command === 'plan' || command === 'up') {
    const price = await lookupPrice();
    const runId = typeof args.run === 'string' ? args.run : `nb-${runtime}-${stamp()}`;
    const twoMachine = args['two-machine'] === true;
    const plan = buildCloudPlan({ region, instanceType, pricePerHour: price, maxHours, maxUsd, runId, now: new Date(), sshCidrs: await publicCidrs(), s3Bucket, iamInstanceProfile, twoMachine, runtime });
    if (command === 'plan') {
      const s3Note = plan.s3 ? ` Results auto-sync to ${plan.s3.uri}.` : '';
      print(plan, `Run ${plan.runId} (${plan.runtime}, ${plan.topology}): ${plan.instanceCount}x ${plan.instanceType} in ${plan.region}, at most ${plan.maxHours} h = ${plan.estimatedMaxUsd} USD (cap ${plan.maxUsd}). Expires ${plan.expiresAt}.${s3Note} Nothing was created.`);
      return EXIT.PASS;
    }
    if (args.confirm !== true) {
      throw new UsageError('up creates billable resources and needs --confirm', { code: 'E_CLOUD_CONFIRM', fix: 'Review `plan`, then re-run with --confirm.' });
    }
    const imageId = (await awsJson(['ssm', 'get-parameter', '--name', '/aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id'])).Parameter.Value;
    const state = await bringUp(awsJson, plan, { imageId, keyFile: writeKey });
    print({ ...state, expiresAt: plan.expiresAt, estimatedMaxUsd: plan.estimatedMaxUsd }, `Up: ${state.runId} at ${state.publicIp}. Expires ${plan.expiresAt}. Next: start --run ${state.runId}`);
    return EXIT.PASS;
  }

  if (command === 'sweep') {
    const expired = await findExpiredRuns(awsJson, new Date());
    const results = [];
    for (const runId of expired) results.push(await tearDown(awsJson, runId));
    print({ expired, results }, expired.length ? `Swept ${expired.join(', ')}` : 'Nothing expired.');
    return results.some((r) => r.remaining > 0) ? EXIT.FAILURE : EXIT.PASS;
  }

  const runId = requireRun();

  if (command === 'down') {
    const outcome = await tearDown(awsJson, runId);
    rmSync(keyPath(runId), { force: true });
    print(outcome, `Down: deleted ${outcome.deleted.length}, errors ${outcome.errors.length}, remaining ${outcome.remaining}.`);
    return outcome.remaining === 0 && outcome.errors.length === 0 ? EXIT.PASS : EXIT.FAILURE;
  }

  if (command === 'status') {
    try {
      const instance = await driverOf(runId);
      const hours = (Date.now() - Date.parse(instance.launchedAt)) / 3_600_000;
      let sshRes = sshRun(instance.ip, runId, 'tail -n 15 "$HOME/run.log" 2>/dev/null; pgrep -fa "scripts/run.js" | head -1');
      if (sshRes.status !== 0 && /timed out/i.test(sshRes.stderr || '')) {
        const added = await reconcileSshCidrs(instance.sgId);
        if (added.length > 0) sshRes = sshRun(instance.ip, runId, 'tail -n 15 "$HOME/run.log" 2>/dev/null; pgrep -fa "scripts/run.js" | head -1');
      }
      const sshReachable = sshRes.status === 0;
      const tail = sshReachable ? sshRes.stdout : '';
      const sshError = sshReachable ? null : (sshRes.stderr || `ssh exited with ${sshRes.status}`).trim();
      const statusText = sshReachable
        ? `${instance.state} ${instance.ip} running ${hours.toFixed(2)} h, expires ${instance.expires}\n${tail}`
        : `${instance.state} ${instance.ip} running ${hours.toFixed(2)} h, expires ${instance.expires}\nSSH unreachable: ${sshError}`;
      print({ ...instance, hoursRunning: Math.round(hours * 100) / 100, sshReachable, sshError, tail, s3Uri: s3Bucket ? `s3://${s3Bucket}/runs/${runId}` : null }, statusText);
      return EXIT.PASS;
    } catch (error) {
      if (s3Bucket && error instanceof CliError && error.code === 'E_CLOUD_NO_INSTANCE') {
        const s3Uri = `s3://${s3Bucket}/runs/${runId}`;
        const statusRes = spawnSync('aws', ['s3', 'cp', `${s3Uri}/status.json`, '-', '--region', s3Region, '--profile', profile], { encoding: 'utf8' });
        if (statusRes.status === 0 && statusRes.stdout.trim()) {
          const parsed = JSON.parse(statusRes.stdout);
          print({ ...parsed, source: 's3' }, `EC2 terminated; S3 status for ${runId}: ${parsed.status} (exit ${parsed.exitCode}) at ${parsed.finishedAt ?? parsed.startedAt}\nResults: ${s3Uri}`);
          return EXIT.PASS;
        }
      }
      throw error;
    }
  }

  if (command === 'fetch') {
    const dest = join(ROOT_DIR, 'results', `cloud-${runId}`);
    mkdirSync(dest, { recursive: true });
    let instance = null;
    try {
      instance = await driverOf(runId);
    } catch (error) {
      if (!(s3Bucket && error instanceof CliError && error.code === 'E_CLOUD_NO_INSTANCE')) throw error;
    }
    if (instance) {
      const result = spawnSync('scp', ['-r', '-i', keyPath(runId), ...SSH_OPTIONS, `ubuntu@${instance.ip}:nextrush/apps/benchmark/results/.`, dest], { stdio: 'inherit' });
      spawnSync('scp', ['-i', keyPath(runId), ...SSH_OPTIONS, `ubuntu@${instance.ip}:doctor.json`, `ubuntu@${instance.ip}:run.log`, `ubuntu@${instance.ip}:status.json`, dest], { stdio: 'ignore' });
      if (result.status === 0) {
        print({ dest, source: 'ec2' }, `Fetched to ${dest}`);
        return EXIT.PASS;
      }
      if (!s3Bucket) return EXIT.FAILURE;
    }
    const s3Uri = `s3://${s3Bucket}/runs/${runId}`;
    const s3Sync = spawnSync('aws', ['s3', 'sync', s3Uri, dest, '--region', s3Region, '--profile', profile], { stdio: 'inherit' });
    if (s3Sync.status !== 0) {
      throw new CliError({ code: 'E_CLOUD_FETCH', message: `failed to fetch ${runId} from EC2 or ${s3Uri}`, fix: `Check AWS S3 bucket ${s3Bucket} and run id ${runId}.`, exitCode: EXIT.FAILURE });
    }
    print({ dest, source: 's3', s3Uri }, `Fetched from ${s3Uri} to ${dest}`);
    return EXIT.PASS;
  }

  const fleet = await instancesOf(runId);
  const { server: instance, client: clientInstance } = resolveFleetRoles(fleet);
  const fleetRuntime = instance.runtime || runtime;

  if (command === 'start') {
    const defaultArgs = fleetRuntime === 'bun' ? '--publish --suite core --rt bun' : '--publish --suite core --rt node';
    const benchArgs = String(args['bench-args'] ?? defaultArgs);
    const splitArgs = benchArgs.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g)?.map((t) => t.replace(/^['"]|['"]$/g, '')) ?? [];
    const planProbe = spawnSync(process.execPath, [join(ROOT_DIR, 'scripts', 'run.js'), ...splitArgs, '--plan', '--json'], { encoding: 'utf8', stdio: 'pipe' });
    if (planProbe.status !== 0 && planProbe.status !== 3) {
      throw new CliError({
        code: 'E_CLOUD_BENCH_ARGS',
        message: `invalid --bench-args "${benchArgs}": ${(planProbe.stderr || planProbe.stdout || '').trim().slice(0, 300)}`,
        fix: 'Verify flags with `node scripts/run.js <bench-args> --plan --json`.',
        exitCode: EXIT.USAGE,
      });
    }
    const benchPlan = planProbe.stdout.trim() ? JSON.parse(planProbe.stdout).plan : null;
    const mismatched = (benchPlan?.frameworks ?? []).filter((id) => FRAMEWORKS[id] && runtimeOf(FRAMEWORKS[id]) !== fleetRuntime);
    if (mismatched.length > 0) {
      throw new CliError({
        code: 'E_CLOUD_RUNTIME_MISMATCH',
        message: `instance ${runId} is isolated to "${fleetRuntime}", but --bench-args includes non-${fleetRuntime} target(s): ${mismatched.join(', ')}`,
        fix: `Provision a separate --runtime ${fleetRuntime === 'node' ? 'bun' : 'node'} instance, or pass --rt ${fleetRuntime} in --bench-args.`,
        exitCode: EXIT.USAGE,
      });
    }
    const estMinutes = Number(benchPlan?.estimate?.totalMinutes ?? 0);
    const remainingMinutes = (Date.parse(instance.expires) - Date.now()) / 60_000;
    if (Number.isFinite(remainingMinutes) && estMinutes > 0 && estMinutes + 20 > remainingMinutes) {
      const neededHours = Math.ceil((estMinutes + 25) / 60);
      throw new CliError({
        code: 'E_CLOUD_TTL_TOO_SHORT',
        message: `benchmark needs ~${Math.ceil(estMinutes + 20)} min (${Math.round(estMinutes)} min run + 20 min setup), but ${runId} expires in ${Math.max(0, Math.round(remainingMinutes))} min`,
        fix: `Use a shorter profile (e.g. --profile modern) or re-provision with --max-hours ${neededHours}.`,
        exitCode: EXIT.USAGE,
      });
    }

    for (const node of fleet) await ensureSshReady(node, runId);
    const smokeFirst = args['no-smoke-first'] === true ? false : (args['smoke-first'] === true || estMinutes > 10);
    const scratch = mkdtempSync(join(tmpdir(), 'nb-clone-'));
    try {
      const clone = join(scratch, 'nextrush');
      const cloned = spawnSync('git', ['clone', '--depth', '1', '--no-local', `file://${resolve(REPO_ROOT)}`, clone], { stdio: 'inherit' });
      if (cloned.status !== 0) {
        throw new CliError({ code: 'E_CLOUD_BUNDLE', message: 'git clone failed while bundling repository', fix: 'Check git status and repository health.', exitCode: EXIT.FAILURE });
      }
      const tarred = spawnSync('tar', ['-C', scratch, '-czf', join(scratch, 'repo.tgz'), 'nextrush'], { stdio: 'inherit' });
      if (tarred.status !== 0) {
        throw new CliError({ code: 'E_CLOUD_BUNDLE', message: 'tar packaging failed', fix: 'Check disk space in /tmp.', exitCode: EXIT.FAILURE });
      }
      if (clientInstance) {
        const agentToken = randomBytes(24).toString('hex');
        const ttlMinutes = Number.isFinite(remainingMinutes) && remainingMinutes > 0 ? Math.ceil(remainingMinutes) : Math.round(maxHours * 60);
        writeFileSync(join(scratch, 'setup-server.sh'), setupScript(undefined, { runtime: fleetRuntime, role: 'server' }));
        writeFileSync(join(scratch, 'setup-client.sh'), setupScript(undefined, { runtime: 'node', role: 'client' }));
        writeFileSync(join(scratch, 'server-init.sh'), buildTwoMachineServerScript({ agentToken, runtime: fleetRuntime, ttlMinutes, autoShutdown }));
        writeFileSync(
          join(scratch, 'run.sh'),
          buildTwoMachineClientScript({
            benchArgs,
            runId,
            serverHost: instance.privateIp || instance.ip,
            agentToken,
            s3Bucket,
            s3Region,
            autoShutdown,
          })
        );
        const srvUp = spawnSync('scp', ['-i', keyPath(runId), ...SSH_OPTIONS, join(scratch, 'repo.tgz'), join(scratch, 'setup-server.sh'), join(scratch, 'server-init.sh'), `ubuntu@${instance.ip}:`], { stdio: 'inherit' });
        if (srvUp.status !== 0) throw new CliError({ code: 'E_CLOUD_UPLOAD', message: 'server upload failed', fix: 'Check `status`, then retry `start`.', exitCode: EXIT.ENVIRONMENT });
        sshRun(instance.ip, runId, 'mv "$HOME/setup-server.sh" "$HOME/setup.sh"');
        const cliUp = spawnSync('scp', ['-i', keyPath(runId), ...SSH_OPTIONS, join(scratch, 'repo.tgz'), join(scratch, 'setup-client.sh'), join(scratch, 'run.sh'), `ubuntu@${clientInstance.ip}:`], { stdio: 'inherit' });
        if (cliUp.status !== 0) throw new CliError({ code: 'E_CLOUD_UPLOAD', message: 'client upload failed', fix: 'Check `status`, then retry `start`.', exitCode: EXIT.ENVIRONMENT });
        sshRun(clientInstance.ip, runId, 'mv "$HOME/setup-client.sh" "$HOME/setup.sh"');
      } else {
        writeFileSync(join(scratch, 'setup.sh'), setupScript(undefined, { runtime: fleetRuntime, role: 'both' }));
        writeFileSync(
          join(scratch, 'run.sh'),
          buildAndRunScript({
            benchArgs,
            runId,
            s3Bucket,
            s3Region,
            autoShutdown,
            smokeFirst,
          })
        );
        const upload = spawnSync('scp', ['-i', keyPath(runId), ...SSH_OPTIONS, join(scratch, 'repo.tgz'), join(scratch, 'setup.sh'), join(scratch, 'run.sh'), `ubuntu@${instance.ip}:`], { stdio: 'inherit' });
        if (upload.status !== 0) throw new CliError({ code: 'E_CLOUD_UPLOAD', message: 'upload failed', fix: 'Check `status`, then retry `start`.', exitCode: EXIT.ENVIRONMENT });
      }
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
    if (clientInstance) {
      sshRun(instance.ip, runId, 'rm -rf "$HOME/nextrush" && tar -xzf repo.tgz && (setsid nohup bash "$HOME/server-init.sh" > "$HOME/server.log" 2>&1 < /dev/null &)');
    }
    const driverIp = clientInstance ? clientInstance.ip : instance.ip;
    const remote = 'rm -rf "$HOME/nextrush" && tar -xzf repo.tgz && (setsid nohup bash "$HOME/run.sh" > "$HOME/run.log" 2>&1 < /dev/null &) ; sleep 2 ; test -f "$HOME/status.json"';
    const launched = sshRun(driverIp, runId, remote);
    if (launched.status !== 0) {
      throw new CliError({
        code: 'E_CLOUD_START',
        message: `remote launch failed on ${driverIp}: ${(launched.stderr || launched.stdout || `exit ${launched.status}`).trim()}`,
        fix: `Check remote log via status --run ${runId}.`,
        exitCode: EXIT.ENVIRONMENT,
      });
    }
    const s3Note = s3Bucket ? ` Auto-sync: s3://${s3Bucket}/runs/${runId}` : '';
    print({ runId, started: true, smokeFirst, estimatedMinutes: estMinutes || null, s3Uri: s3Bucket ? `s3://${s3Bucket}/runs/${runId}` : null }, `Started on ${instance.ip}.${s3Note} Poll with: status --run ${runId}`);
    return EXIT.PASS;
  }
  return EXIT.USAGE;
}

try {
  process.exit(await main());
} catch (error) {
  exitWithError(error, { json });
}
