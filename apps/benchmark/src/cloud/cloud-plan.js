import { CliError } from '../core/cli-error.js';
import { EXIT } from '../core/exit-codes.js';

export const CLOUD_PLAN_SCHEMA = 'nextrush-benchmark-cloud-plan/v1';
export const BUDGET_CEILING_USD = 30;
export const TAG_KEY = 'nextrush-bench';
const MAX_SSH_RULES = 8;

const fail = (code, message, fix, exitCode = EXIT.USAGE) => new CliError({ code, message, fix, exitCode });
const round2 = (value) => Math.round(value * 100) / 100;

export function parsePricePerHour(priceList) {
  for (const entry of priceList ?? []) {
    try {
      const terms = Object.values(JSON.parse(entry).terms?.OnDemand ?? {});
      for (const term of terms) {
        for (const dimension of Object.values(term.priceDimensions ?? {})) {
          const price = Number(dimension.pricePerUnit?.USD);
          if (Number.isFinite(price) && price > 0) return price;
        }
      }
    } catch {
      continue;
    }
  }
  return null;
}

export function cloudTags({ runId, now, maxHours, runtime = 'node' }) {
  const expires = new Date(now.getTime() + maxHours * 3_600_000).toISOString();
  return {
    [TAG_KEY]: 'true',
    [`${TAG_KEY}:run`]: runId,
    [`${TAG_KEY}:expires`]: expires,
    [`${TAG_KEY}:runtime`]: runtime,
  };
}

export function userDataFor({ ttlMinutes }) {
  return `#!/bin/bash\nshutdown -h +${ttlMinutes}\n`;
}

export function isExpired(expires, now) {
  const at = Date.parse(expires ?? '');
  return Number.isNaN(at) || at <= now.getTime();
}

const PUBLIC_OR_WIDE = /^(0\.0\.0\.0|::)\//;
const SINGLE_HOST = /^(\d{1,3}\.){3}\d{1,3}\/32$/;

const S3_BUCKET_NAME = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;

const VALID_CLOUD_RUNTIMES = new Set(['node', 'bun']);

export function buildCloudPlan({ region, instanceType, pricePerHour, maxHours, maxUsd, runId, now, sshCidrs, s3Bucket, iamInstanceProfile, twoMachine = false, runtime = 'node' }) {
  if (!VALID_CLOUD_RUNTIMES.has(runtime)) {
    throw fail('E_CLOUD_RUNTIME', `invalid --runtime "${runtime}" (expected "node" or "bun")`, 'Pass --runtime node or --runtime bun.');
  }
  if (!(Number.isFinite(pricePerHour) && pricePerHour > 0)) {
    throw fail('E_CLOUD_PRICE', `no usable price for ${instanceType} in ${region}`, 'Pass --price-per-hour from the AWS pricing page, or retry when the pricing API answers.');
  }
  if (!(maxUsd > 0) || maxUsd > BUDGET_CEILING_USD) {
    throw fail('E_CLOUD_BUDGET_CEILING', `--max-usd ${maxUsd} is outside 0 to ${BUDGET_CEILING_USD} USD`, `Use a value up to ${BUDGET_CEILING_USD}.`);
  }
  const cidrs = [...new Set(sshCidrs ?? [])];
  if (cidrs.length === 0 || cidrs.length > MAX_SSH_RULES) {
    throw fail('E_CLOUD_SSH_CIDR', `SSH needs between 1 and ${MAX_SSH_RULES} single addresses, got ${cidrs.length}`, 'Let the tool detect your address, or pass --ssh-cidr <your.ip>/32 (repeat with commas).');
  }
  for (const cidr of cidrs) {
    if (PUBLIC_OR_WIDE.test(cidr) || !SINGLE_HOST.test(cidr) || /^(10|127|192\.168)\./.test(cidr)) {
      throw fail('E_CLOUD_SSH_CIDR', `SSH must be limited to single public addresses, got "${cidr}"`, 'Let the tool detect your address, or pass --ssh-cidr <your.ip>/32.');
    }
  }

  const instanceCount = twoMachine ? 2 : 1;
  const estimatedMaxUsd = round2(pricePerHour * maxHours * instanceCount);
  if (estimatedMaxUsd > maxUsd) {
    throw fail(
      'E_CLOUD_BUDGET',
      `${maxHours} h at ${pricePerHour} USD/h can cost ${estimatedMaxUsd} USD, above the ${maxUsd} USD cap`,
      `Lower --max-hours to ${Math.floor((maxUsd / pricePerHour) * 10) / 10} or raise --max-usd.`
    );
  }

  if (s3Bucket !== undefined && s3Bucket !== null && !S3_BUCKET_NAME.test(String(s3Bucket))) {
    throw fail('E_CLOUD_S3_BUCKET', `invalid S3 bucket name "${s3Bucket}"`, 'Pass a valid bucket name via --s3-bucket or use --no-s3.');
  }

  const tags = cloudTags({ runId, now, maxHours, runtime });
  const resourceTypes = twoMachine
    ? ['vpc', 'subnet', 'internet-gateway', 'route', 'security-group', 'placement-group', 'key-pair', 'instance']
    : ['vpc', 'subnet', 'internet-gateway', 'route', 'security-group', 'key-pair', 'instance'];
  return {
    schema: CLOUD_PLAN_SCHEMA,
    runId,
    region,
    runtime,
    topology: twoMachine ? 'two-machine' : 'single-machine',
    twoMachine: Boolean(twoMachine),
    instanceCount,
    instanceType,
    pricePerHour,
    maxHours,
    maxUsd,
    estimatedMaxUsd,
    expiresAt: tags[`${TAG_KEY}:expires`],
    tags,
    ...(s3Bucket
      ? {
          s3: {
            bucket: s3Bucket,
            prefix: `runs/${runId}`,
            uri: `s3://${s3Bucket}/runs/${runId}`,
            iamInstanceProfile: iamInstanceProfile ?? 'nextrush-bench-s3-uploader',
          },
        }
      : {}),
    securityGroup: { ingress: cidrs.map((cidr) => ({ protocol: 'tcp', port: 22, cidr })) },
    ...(twoMachine ? { placementGroup: { name: `nb-${runId}`, strategy: 'cluster' } } : {}),
    resources: resourceTypes.map((type) => ({ type })),
    teardown: 'terminate the instance, then delete key pair, security group, internet gateway, subnet and VPC; the instance also powers off at expiry',
  };
}
