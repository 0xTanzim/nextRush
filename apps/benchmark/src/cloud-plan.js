import { CliError } from './cli-error.js';
import { EXIT } from './exit-codes.js';

export const CLOUD_PLAN_SCHEMA = 'nextrush-benchmark-cloud-plan/v1';
export const BUDGET_CEILING_USD = 30;
export const TAG_KEY = 'nextrush-bench';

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

export function cloudTags({ runId, now, maxHours }) {
  const expires = new Date(now.getTime() + maxHours * 3_600_000).toISOString();
  return { [TAG_KEY]: 'true', [`${TAG_KEY}:run`]: runId, [`${TAG_KEY}:expires`]: expires };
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

export function buildCloudPlan({ region, instanceType, pricePerHour, maxHours, maxUsd, runId, now, sshCidr }) {
  if (!(Number.isFinite(pricePerHour) && pricePerHour > 0)) {
    throw fail('E_CLOUD_PRICE', `no usable price for ${instanceType} in ${region}`, 'Pass --price-per-hour from the AWS pricing page, or retry when the pricing API answers.');
  }
  if (!(maxUsd > 0) || maxUsd > BUDGET_CEILING_USD) {
    throw fail('E_CLOUD_BUDGET_CEILING', `--max-usd ${maxUsd} is outside 0 to ${BUDGET_CEILING_USD} USD`, `Use a value up to ${BUDGET_CEILING_USD}.`);
  }
  if (PUBLIC_OR_WIDE.test(sshCidr) || !SINGLE_HOST.test(sshCidr) || /^(10|127|192\.168)\./.test(sshCidr)) {
    throw fail('E_CLOUD_SSH_CIDR', `SSH must be limited to one public address, got "${sshCidr}"`, 'Let the tool detect your address, or pass --ssh-cidr <your.ip>/32.');
  }

  const estimatedMaxUsd = round2(pricePerHour * maxHours);
  if (estimatedMaxUsd > maxUsd) {
    throw fail(
      'E_CLOUD_BUDGET',
      `${maxHours} h at ${pricePerHour} USD/h can cost ${estimatedMaxUsd} USD, above the ${maxUsd} USD cap`,
      `Lower --max-hours to ${Math.floor((maxUsd / pricePerHour) * 10) / 10} or raise --max-usd.`
    );
  }

  const tags = cloudTags({ runId, now, maxHours });
  return {
    schema: CLOUD_PLAN_SCHEMA,
    runId,
    region,
    instanceType,
    pricePerHour,
    maxHours,
    maxUsd,
    estimatedMaxUsd,
    expiresAt: tags[`${TAG_KEY}:expires`],
    tags,
    securityGroup: { ingress: [{ protocol: 'tcp', port: 22, cidr: sshCidr }] },
    resources: ['vpc', 'subnet', 'internet-gateway', 'route', 'security-group', 'key-pair', 'instance'].map((type) => ({ type })),
    teardown: 'terminate the instance, then delete key pair, security group, internet gateway, subnet and VPC; the instance also powers off at expiry',
  };
}
