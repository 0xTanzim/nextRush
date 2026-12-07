#!/usr/bin/env node

import { execFile, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { parseArgsOrExit } from '../src/core/args.js';
import { CliError, UsageError, exitWithError } from '../src/core/cli-error.js';
import { bringUp, findExpiredRuns, tearDown } from '../src/cloud/cloud-lifecycle.js';
import { buildCloudPlan, parsePricePerHour } from '../src/cloud/cloud-plan.js';
import { buildAndRunScript, setupScript } from '../src/cloud/cloud-remote.js';
import { EXIT } from '../src/core/exit-codes.js';
import { REPO_ROOT, ROOT_DIR } from '../src/core/paths.js';

const run = promisify(execFile);
const COMMANDS = ['plan', 'up', 'start', 'status', 'fetch', 'down', 'sweep'];
const FLAGS = {
  values: ['profile', 'region', 'instance-type', 'max-hours', 'max-usd', 'price-per-hour', 'ssh-cidr', 'run', 'bench-args', 's3-bucket', 's3-region', 'iam-profile'],
  booleans: ['confirm', 'json', 'help', 'no-s3', 'no-auto-shutdown'],
};
const HELP = `Usage: node scripts/cloud-bench.js <command> [flags]

Runs the benchmark on a short-lived AWS instance so the host is quiet and every resource has an owner and an expiry.

  plan     print what would be created and its worst-case cost; creates nothing
  up       create the network and instance (requires --confirm)
  start    upload this commit, install tools, build, and start the benchmark in the background
  status   instance state, estimated spend and the tail of the remote log
  fetch    copy the remote results into results/cloud-<run>/
  down     terminate the instance and delete everything tagged with the run
  sweep    tear down every run whose expiry tag has passed

Flags: --profile <aws profile> --region <r> --instance-type <t> --max-hours <h> (default 3)
       --max-usd <usd> (default 10, ceiling 30) --run <id> --bench-args "<run.js flags>"
       --s3-bucket <bucket> --s3-region <r> --iam-profile <name> --no-s3 --no-auto-shutdown --confirm --json
Every resource is tagged nextrush-bench:run and nextrush-bench:expires; the instance powers off at expiry.
`;

const argv = process.argv.slice(2);
const command = argv.find((a, i) => COMMANDS.includes(a) && !(argv[i - 1] ?? '').startsWith('--'));
const args = parseArgsOrExit(FLAGS, command ? argv.filter((a, i) => !(a === command && i === argv.indexOf(command))) : argv);
const json = args.json === true;

const profile = args.profile ?? process.env.AWS_PROFILE ?? 'nextrush-dev';
const region = args.region ?? 'ap-southeast-1';
const instanceType = args['instance-type'] ?? 'c5.xlarge';
const maxHours = Number(args['max-hours'] ?? 3);
const maxUsd = Number(args['max-usd'] ?? 10);
const DEFAULT_S3_BUCKET = 'nextrush-bench-834296118359-ap-southeast-1';
const s3Bucket = args['no-s3'] === true ? null : (args['s3-bucket'] ?? process.env.NEXTRUSH_BENCH_S3_BUCKET ?? DEFAULT_S3_BUCKET);
const s3Region = args['s3-region'] ?? region;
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

async function publicCidrs() {
  if (args['ssh-cidr']) return String(args['ssh-cidr']).split(',').map((c) => c.trim());
  const seen = new Set();
  for (let i = 0; i < 10; i += 1) {
    const response = await fetch('https://checkip.amazonaws.com', { signal: AbortSignal.timeout(5000) }).catch(() => null);
    if (response?.ok) seen.add(`${(await response.text()).trim()}/32`);
  }
  return [...seen];
}

const stamp = () => new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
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

async function instanceOf(runId) {
  const data = await awsJson([
    'ec2', 'describe-instances', '--filters', `Name=tag:nextrush-bench:run,Values=${runId}`,
    'Name=instance-state-name,Values=pending,running,stopping,stopped',
  ]);
  const instance = data.Reservations?.[0]?.Instances?.[0];
  if (!instance) throw new CliError({ code: 'E_CLOUD_NO_INSTANCE', message: `no live instance for run ${runId}`, fix: 'Run `up` first, or check `down` already ran.', exitCode: EXIT.FAILURE });
  const tags = Object.fromEntries((instance.Tags ?? []).map((t) => [t.Key, t.Value]));
  return { id: instance.InstanceId, ip: instance.PublicIpAddress, state: instance.State.Name, launchedAt: instance.LaunchTime, expires: tags['nextrush-bench:expires'] };
}

function print(value, human) {
  process.stdout.write(json ? `${JSON.stringify(value)}\n` : `${human}\n`);
}

async function main() {
  if (args.help === true || !command) {
    process.stdout.write(HELP);
    return command ? EXIT.PASS : EXIT.USAGE;
  }

  if (command === 'plan' || command === 'up') {
    const price = await lookupPrice();
    const runId = typeof args.run === 'string' ? args.run : `nb-${stamp()}`;
    const plan = buildCloudPlan({ region, instanceType, pricePerHour: price, maxHours, maxUsd, runId, now: new Date(), sshCidrs: await publicCidrs(), s3Bucket, iamInstanceProfile });
    if (command === 'plan') {
      const s3Note = plan.s3 ? ` Results auto-sync to ${plan.s3.uri}.` : '';
      print(plan, `Run ${plan.runId}: ${plan.instanceType} in ${plan.region}, at most ${plan.maxHours} h = ${plan.estimatedMaxUsd} USD (cap ${plan.maxUsd}). Expires ${plan.expiresAt}.${s3Note} Nothing was created.`);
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
      const instance = await instanceOf(runId);
      const hours = (Date.now() - Date.parse(instance.launchedAt)) / 3_600_000;
      const tail = sshRun(instance.ip, runId, 'tail -n 15 "$HOME/run.log" 2>/dev/null; pgrep -fa "scripts/run.js" | head -1').stdout;
      print({ ...instance, hoursRunning: Math.round(hours * 100) / 100, tail, s3Uri: s3Bucket ? `s3://${s3Bucket}/runs/${runId}` : null }, `${instance.state} ${instance.ip} running ${hours.toFixed(2)} h, expires ${instance.expires}\n${tail}`);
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
      instance = await instanceOf(runId);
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

  const instance = await instanceOf(runId);

  if (command === 'start') {
    for (let attempt = 0; attempt < 30 && sshRun(instance.ip, runId, 'true').status !== 0; attempt += 1) {
      await new Promise((r) => setTimeout(r, 5000));
    }
    const scratch = mkdtempSync(join(tmpdir(), 'nb-clone-'));
    try {
      const clone = join(scratch, 'nextrush');
      spawnSync('git', ['clone', '--depth', '1', '--no-local', `file://${resolve(REPO_ROOT)}`, clone], { stdio: 'inherit' });
      spawnSync('tar', ['-C', scratch, '-czf', join(scratch, 'repo.tgz'), 'nextrush']);
      writeFileSync(join(scratch, 'setup.sh'), setupScript());
      writeFileSync(
        join(scratch, 'run.sh'),
        buildAndRunScript({
          benchArgs: String(args['bench-args'] ?? '--publish --suite core --rt node'),
          runId,
          s3Bucket,
          s3Region,
          autoShutdown,
        })
      );
      const upload = spawnSync('scp', ['-i', keyPath(runId), ...SSH_OPTIONS, join(scratch, 'repo.tgz'), join(scratch, 'setup.sh'), join(scratch, 'run.sh'), `ubuntu@${instance.ip}:`], { stdio: 'inherit' });
      if (upload.status !== 0) throw new CliError({ code: 'E_CLOUD_UPLOAD', message: 'upload failed', fix: 'Check `status`, then retry `start`.', exitCode: EXIT.ENVIRONMENT });
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
    const remote = 'tar -xzf repo.tgz && (setsid nohup bash -c "bash setup.sh && bash run.sh" > run.log 2>&1 < /dev/null &) ; sleep 1; echo launched';
    sshRun(instance.ip, runId, remote);
    const s3Note = s3Bucket ? ` Auto-sync: s3://${s3Bucket}/runs/${runId}` : '';
    print({ runId, started: true, s3Uri: s3Bucket ? `s3://${s3Bucket}/runs/${runId}` : null }, `Started on ${instance.ip}.${s3Note} Poll with: status --run ${runId}`);
    return EXIT.PASS;
  }
  return EXIT.USAGE;
}

try {
  process.exit(await main());
} catch (error) {
  exitWithError(error, { json });
}
