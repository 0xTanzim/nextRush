import { CliError } from '../core/cli-error.js';
import { EXIT } from '../core/exit-codes.js';
import { TAG_KEY, isExpired, userDataFor } from './cloud-plan.js';

const RUN_TAG = `${TAG_KEY}:run`;
const EXPIRES_TAG = `${TAG_KEY}:expires`;
const LIVE_STATES = 'pending,running,stopping,stopped,shutting-down';
const RETRIES = 8;
const RETRY_DELAY_MS = 10_000;

const tagSpec = (resourceType, tags) =>
  `ResourceType=${resourceType},Tags=[${Object.entries(tags).map(([Key, Value]) => `{Key=${Key},Value=${Value}}`).join(',')}]`;

const byRun = (runId) => ['--filters', `Name=tag:${RUN_TAG},Values=${runId}`];
const byAnyRun = () => ['--filters', `Name=tag:${TAG_KEY},Values=true`];

function tagMap(tags) {
  return Object.fromEntries((tags ?? []).map((tag) => [tag.Key, tag.Value]));
}

async function discover(aws, filter) {
  const [vpcs, subnets, gateways, groups, keys, reservations] = await Promise.all([
    aws(['ec2', 'describe-vpcs', ...filter]),
    aws(['ec2', 'describe-subnets', ...filter]),
    aws(['ec2', 'describe-internet-gateways', ...filter]),
    aws(['ec2', 'describe-security-groups', ...filter]),
    aws(['ec2', 'describe-key-pairs', ...filter]),
    aws(['ec2', 'describe-instances', ...filter, `Name=instance-state-name,Values=${LIVE_STATES}`]),
  ]);
  return {
    vpcs: vpcs.Vpcs ?? [],
    subnets: subnets.Subnets ?? [],
    gateways: gateways.InternetGateways ?? [],
    groups: groups.SecurityGroups ?? [],
    keys: keys.KeyPairs ?? [],
    instances: (reservations.Reservations ?? []).flatMap((r) => r.Instances ?? []),
  };
}

export async function leftovers(aws, runId) {
  const found = await discover(aws, byRun(runId));
  return [
    ...found.instances.map((i) => ({ type: 'instance', id: i.InstanceId })),
    ...found.keys.map((k) => ({ type: 'key-pair', id: k.KeyName })),
    ...found.groups.map((g) => ({ type: 'security-group', id: g.GroupId })),
    ...found.gateways.map((g) => ({ type: 'internet-gateway', id: g.InternetGatewayId })),
    ...found.subnets.map((s) => ({ type: 'subnet', id: s.SubnetId })),
    ...found.vpcs.map((v) => ({ type: 'vpc', id: v.VpcId })),
  ];
}

async function withRetries(sleep, action) {
  let last;
  for (let attempt = 0; attempt < RETRIES; attempt += 1) {
    try {
      return await action();
    } catch (error) {
      last = error;
      if (!/DependencyViolation|IncorrectState|InvalidGroup\.InUse|Invalid IAM Instance Profile/.test(String(error.message))) throw error;
      await sleep(RETRY_DELAY_MS);
    }
  }
  throw last;
}

export async function tearDown(aws, runId, { sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const deleted = [];
  const errors = [];
  const attempt = async (type, id, action) => {
    try {
      await action();
      deleted.push({ type, id });
    } catch (error) {
      errors.push({ type, id, message: String(error.message).slice(0, 300) });
    }
  };

  const found = await discover(aws, byRun(runId));

  if (found.instances.length > 0) {
    const ids = found.instances.map((i) => i.InstanceId);
    await attempt('instance', ids.join(','), async () => {
      await aws(['ec2', 'terminate-instances', '--instance-ids', ...ids]);
      await aws(['ec2', 'wait', 'instance-terminated', '--instance-ids', ...ids]);
    });
  }
  for (const key of found.keys) {
    await attempt('key-pair', key.KeyName, () => aws(['ec2', 'delete-key-pair', '--key-name', key.KeyName]));
  }
  for (const group of found.groups) {
    await attempt('security-group', group.GroupId, () =>
      withRetries(sleep, () => aws(['ec2', 'delete-security-group', '--group-id', group.GroupId]))
    );
  }
  for (const gateway of found.gateways) {
    await attempt('internet-gateway', gateway.InternetGatewayId, async () => {
      for (const attachment of gateway.Attachments ?? []) {
        await withRetries(sleep, () =>
          aws(['ec2', 'detach-internet-gateway', '--internet-gateway-id', gateway.InternetGatewayId, '--vpc-id', attachment.VpcId])
        );
      }
      await aws(['ec2', 'delete-internet-gateway', '--internet-gateway-id', gateway.InternetGatewayId]);
    });
  }
  for (const subnet of found.subnets) {
    await attempt('subnet', subnet.SubnetId, () =>
      withRetries(sleep, () => aws(['ec2', 'delete-subnet', '--subnet-id', subnet.SubnetId]))
    );
  }
  await aws(['ec2', 'delete-placement-group', '--group-name', `nb-${runId}`])
    .then(() => deleted.push({ type: 'placement-group', id: `nb-${runId}` }))
    .catch(() => {});
  for (const vpc of found.vpcs) {
    await attempt('vpc', vpc.VpcId, () => withRetries(sleep, () => aws(['ec2', 'delete-vpc', '--vpc-id', vpc.VpcId])));
  }

  const remaining = (await leftovers(aws, runId)).length;
  return { runId, deleted, errors, remaining };
}

export async function findExpiredRuns(aws, now) {
  const found = await discover(aws, byAnyRun());
  const expires = new Map();
  for (const item of [...found.vpcs, ...found.instances]) {
    const tags = tagMap(item.Tags);
    if (tags[RUN_TAG]) expires.set(tags[RUN_TAG], tags[EXPIRES_TAG]);
  }
  return [...expires].filter(([, at]) => isExpired(at, now)).map(([runId]) => runId).sort();
}

export async function bringUp(aws, plan, { imageId, keyFile, sleep, rootGb = 30 } = {}) {
  const { tags, runId } = plan;
  const ttlMinutes = Math.round(plan.maxHours * 60);
  try {
    const vpc = (await aws(['ec2', 'create-vpc', '--cidr-block', '10.77.0.0/16', '--tag-specifications', tagSpec('vpc', tags)])).Vpc.VpcId;
    const subnet = (
      await aws(['ec2', 'create-subnet', '--vpc-id', vpc, '--cidr-block', '10.77.1.0/24', '--availability-zone', `${plan.region}a`, '--tag-specifications', tagSpec('subnet', tags)])
    ).Subnet.SubnetId;
    await aws(['ec2', 'modify-subnet-attribute', '--subnet-id', subnet, '--map-public-ip-on-launch']);

    const gateway = (await aws(['ec2', 'create-internet-gateway', '--tag-specifications', tagSpec('internet-gateway', tags)]))
      .InternetGateway.InternetGatewayId;
    await aws(['ec2', 'attach-internet-gateway', '--internet-gateway-id', gateway, '--vpc-id', vpc]);
    const routeTable = (
      await aws(['ec2', 'describe-route-tables', '--filters', `Name=vpc-id,Values=${vpc}`, 'Name=association.main,Values=true'])
    ).RouteTables[0].RouteTableId;
    await aws(['ec2', 'create-route', '--route-table-id', routeTable, '--destination-cidr-block', '0.0.0.0/0', '--gateway-id', gateway]);

    const group = (
      await aws([
        'ec2', 'create-security-group', '--group-name', `nb-${runId}`, '--description', `nextrush benchmark ${runId}`,
        '--vpc-id', vpc, '--tag-specifications', tagSpec('security-group', tags),
      ])
    ).GroupId;
    for (const { cidr } of plan.securityGroup.ingress) {
      await aws(['ec2', 'authorize-security-group-ingress', '--group-id', group, '--protocol', 'tcp', '--port', '22', '--cidr', cidr]);
    }
    if (plan.twoMachine) {
      await aws(['ec2', 'authorize-security-group-ingress', '--group-id', group, '--protocol', 'tcp', '--port', '8080-8081', '--source-group', group]);
      await aws(['ec2', 'create-placement-group', '--group-name', `nb-${runId}`, '--strategy', 'cluster', '--tag-specifications', tagSpec('placement-group', tags)]);
    }

    const key = await aws(['ec2', 'create-key-pair', '--key-name', `nb-${runId}`, '--key-type', 'ed25519', '--tag-specifications', tagSpec('key-pair', tags)]);
    keyFile(key.KeyMaterial, runId);

    const iamProfile = plan.s3?.iamInstanceProfile;
    const count = plan.twoMachine ? 2 : 1;
    const runArgs = [
      'ec2', 'run-instances', '--image-id', imageId, '--instance-type', plan.instanceType, '--count', String(count),
      '--key-name', key.KeyName ?? `nb-${runId}`, '--subnet-id', subnet, '--security-group-ids', group,
      ...(plan.twoMachine ? ['--placement', `GroupName=nb-${runId}`] : []),
      ...(iamProfile ? ['--iam-instance-profile', `Name=${iamProfile}`] : []),
      '--instance-initiated-shutdown-behavior', 'terminate', '--metadata-options', 'HttpTokens=required',
      '--block-device-mappings', `DeviceName=/dev/sda1,Ebs={VolumeSize=${rootGb},VolumeType=gp3,DeleteOnTermination=true}`,
      '--user-data', userDataFor({ ttlMinutes }),
      '--tag-specifications', tagSpec('instance', tags), tagSpec('volume', tags),
    ];
    const launched = await withRetries(sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))), () => aws(runArgs));
    const instanceIds = launched.Instances.map((i) => i.InstanceId);
    if (plan.twoMachine && instanceIds.length >= 2) {
      await aws(['ec2', 'create-tags', '--resources', instanceIds[0], '--tags', `Key=Name,Value=${runId}-server`, `Key=${TAG_KEY}:role,Value=server`]);
      await aws(['ec2', 'create-tags', '--resources', instanceIds[1], '--tags', `Key=Name,Value=${runId}-client`, `Key=${TAG_KEY}:role,Value=client`]);
    } else if (instanceIds.length >= 1) {
      await aws(['ec2', 'create-tags', '--resources', instanceIds[0], '--tags', `Key=Name,Value=${runId}`]);
    }
    await aws(['ec2', 'wait', 'instance-running', '--instance-ids', ...instanceIds]);
    const described = await aws(['ec2', 'describe-instances', '--instance-ids', ...instanceIds]);
    const instances = described.Reservations.flatMap((r) => r.Instances ?? []);
    const primary = instances.find((i) => i.InstanceId === instanceIds[0]) ?? instances[0];
    const secondary = instanceIds[1] ? (instances.find((i) => i.InstanceId === instanceIds[1]) ?? instances[1]) : null;
    const publicIp = primary.PublicIpAddress;
    const instanceId = primary.InstanceId;
    return {
      runId,
      runtime: plan.runtime ?? 'node',
      topology: plan.twoMachine ? 'two-machine' : 'single-machine',
      instanceId,
      publicIp,
      privateIp: primary.PrivateIpAddress ?? null,
      ...(secondary
        ? {
            clientInstanceId: secondary.InstanceId,
            clientPublicIp: secondary.PublicIpAddress,
            clientPrivateIp: secondary.PrivateIpAddress ?? null,
          }
        : {}),
      vpc,
      subnet,
      gateway,
      group,
    };
  } catch (error) {
    const cleanup = await tearDown(aws, runId, { sleep }).catch((cleanupError) => ({
      deleted: [],
      errors: [{ message: String(cleanupError.message) }],
      remaining: -1,
    }));
    throw new CliError({
      code: 'E_CLOUD_UP',
      message: `bring-up failed: ${error.message}`,
      fix: cleanup.remaining === 0 ? 'Nothing was left behind; fix the cause and retry.' : `Run cloud-bench down --run ${runId}; ${cleanup.remaining} resource(s) may remain.`,
      exitCode: EXIT.ENVIRONMENT,
      details: { cleanup },
    });
  }
}
