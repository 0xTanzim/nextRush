import assert from 'node:assert/strict';
import test from 'node:test';

import { buildCloudPlan } from '../../cloud/cloud-plan.js';
import { bringUp } from '../../cloud/cloud-lifecycle.js';
import { buildAndRunScript, setupScript } from '../../cloud/cloud-remote.js';

test('buildCloudPlan validates S3 bucket names and attaches IAM profile metadata', () => {
  const plan = buildCloudPlan({
    region: 'ap-southeast-1',
    instanceType: 'c7i.16xlarge',
    pricePerHour: 3.2928,
    maxHours: 3,
    maxUsd: 10,
    runId: 'nb-s3-test',
    now: new Date('2026-12-07T16:00:00Z'),
    sshCidrs: ['203.0.113.10/32'],
    s3Bucket: 'nextrush-bench-834296118359-ap-southeast-1',
  });
  assert.equal(plan.s3.bucket, 'nextrush-bench-834296118359-ap-southeast-1');
  assert.equal(plan.s3.uri, 's3://nextrush-bench-834296118359-ap-southeast-1/runs/nb-s3-test');
  assert.equal(plan.s3.iamInstanceProfile, 'nextrush-bench-s3-uploader');

  assert.throws(
    () =>
      buildCloudPlan({
        region: 'ap-southeast-1',
        instanceType: 'c7i.16xlarge',
        pricePerHour: 3.2928,
        maxHours: 3,
        maxUsd: 10,
        runId: 'nb-s3-bad',
        now: new Date('2026-12-07T16:00:00Z'),
        sshCidrs: ['203.0.113.10/32'],
        s3Bucket: 'INVALID_BUCKET!',
      }),
    (err) => err.code === 'E_CLOUD_S3_BUCKET'
  );
});

test('bringUp attaches IAM instance profile and retries on IAM propagation delay', async () => {
  let runAttempts = 0;
  const calls = [];
  const aws = async (args) => {
    calls.push(args);
    const key = `${args[0]} ${args[1]}`;
    if (key === 'ec2 create-vpc') return { Vpc: { VpcId: 'vpc-1' } };
    if (key === 'ec2 create-subnet') return { Subnet: { SubnetId: 'sub-1' } };
    if (key === 'ec2 create-internet-gateway') return { InternetGateway: { InternetGatewayId: 'igw-1' } };
    if (key === 'ec2 describe-route-tables') return { RouteTables: [{ RouteTableId: 'rtb-1' }] };
    if (key === 'ec2 create-security-group') return { GroupId: 'sg-1' };
    if (key === 'ec2 create-key-pair') return { KeyName: 'nb-1', KeyMaterial: 'KEY' };
    if (key === 'ec2 run-instances') {
      runAttempts += 1;
      if (runAttempts === 1) throw new Error('InvalidParameterValue: Invalid IAM Instance Profile name');
      return { Instances: [{ InstanceId: 'i-1' }] };
    }
    if (key === 'ec2 describe-instances') return { Reservations: [{ Instances: [{ InstanceId: 'i-1', PublicIpAddress: '1.2.3.4' }] }] };
    return {};
  };

  const plan = buildCloudPlan({
    region: 'ap-southeast-1',
    instanceType: 'c7i.16xlarge',
    pricePerHour: 3.2928,
    maxHours: 3,
    maxUsd: 10,
    runId: 'nb-iam-retry',
    now: new Date('2026-12-07T16:00:00Z'),
    sshCidrs: ['203.0.113.10/32'],
    s3Bucket: 'nextrush-bench-834296118359-ap-southeast-1',
  });

  const out = await bringUp(aws, plan, { imageId: 'ami-1', keyFile: () => {}, sleep: async () => {} });
  assert.equal(out.instanceId, 'i-1');
  assert.equal(runAttempts, 2);
  const launchCall = calls.find((c) => c[0] === 'ec2' && c[1] === 'run-instances');
  assert.ok(launchCall.includes('--iam-instance-profile'));
  assert.ok(launchCall.includes('Name=nextrush-bench-s3-uploader'));
});

test('setupScript installs AWS CLI v2 and buildAndRunScript uploads to S3 on EXIT trap before shutdown', () => {
  const setup = setupScript();
  assert.match(setup, /awscli\.amazonaws\.com/);

  const runSh = buildAndRunScript({
    benchArgs: '--profile full --suite core',
    runId: 'nb-20261207',
    s3Bucket: 'nextrush-bench-834296118359-ap-southeast-1',
    s3Region: 'ap-southeast-1',
    autoShutdown: true,
  });
  assert.match(runSh, /trap finalize EXIT INT TERM/);
  assert.match(runSh, /bash "\$HOME\/setup\.sh"/);
  assert.match(runSh, /Host load1m=/);
  assert.match(runSh, /upload_progress/);
  assert.match(runSh, /aws s3 sync "\$HOME\/nextrush\/apps\/benchmark\/results" "\$S3_URI\/results"/);
  assert.match(runSh, /if upload_to_s3; then[\s\S]*sudo shutdown -h \+1/);
  assert.match(runSh, /WARNING: S3 upload failed; keeping instance until TTL expiry/);
  assert.match(setup, /DPkg::Lock::Timeout=180/);
  assert.match(setup, /Acquire::Retries=5/);
  assert.match(setup, /archive\.ubuntu\.com/);
  assert.match(setup, /--allow-scripts=pnpm pnpm@/);
  assert.doesNotMatch(setup, /wrk --version \| head -1/);

  const gated = buildAndRunScript({
    benchArgs: '--profile full --suite core --publish',
    runId: 'nb-smoke-gate',
    s3Bucket: 'nextrush-bench-834296118359-ap-southeast-1',
    s3Region: 'ap-southeast-1',
    smokeFirst: true,
  });
  assert.match(gated, /STAGE="smoke_gate"/);
  assert.match(gated, /--frameworks nextrush-node --scenario hello-world --duration 2s --runs 1 --connections 16 --no-pin/);
  assert.ok(gated.indexOf('STAGE="smoke_gate"') < gated.indexOf('STAGE="benchmark"'));
});

test('setupScript version banner survives wrk exiting with status 1 under set -euo pipefail', async () => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, chmodSync, writeFileSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');

  const dir = mkdtempSync(join(tmpdir(), 'wrk-exit1-'));
  try {
    const stub = (name, script) => {
      const p = join(dir, name);
      writeFileSync(p, `#!/bin/bash\n${script}\n`);
      chmodSync(p, 0o755);
    };
    stub('node', 'echo "v26.12.1"');
    stub('bun', 'echo "1.4.5"');
    stub('pnpm', 'echo "12.23.0"');
    stub('oha', 'echo "oha 1.17.0"');
    stub('wrk', 'echo "wrk 4.2.0 [epoll]"; echo "Usage: wrk"; exit 1');

    const snippet = setupScript().split('\n').slice(-3).join('\n');
    const out = execFileSync('bash', ['-euo', 'pipefail', '-c', snippet], {
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
      encoding: 'utf8',
    });
    assert.match(out, /v26\.12\.1/);
    assert.match(out, /1\.4\.5/);
    assert.match(out, /wrk 4\.2\.0 \[epoll\]/);
    assert.match(out, /oha 1\.17\.0/);
    assert.match(out, /12\.23\.0/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
