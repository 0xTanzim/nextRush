import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildCloudPlan } from '../../cloud/cloud-plan.js';
import { findExpiredRuns, leftovers, tearDown, bringUp } from '../../cloud/cloud-lifecycle.js';

function createFakeAws({ failOn = null } = {}) {
  const store = [];
  const calls = [];
  let counter = 0;
  const idFor = (prefix) => `${prefix}-${String(++counter).padStart(4, '0')}`;
  const tagsOf = (args) => {
    const spec = args[args.indexOf('--tag-specifications') + 1] ?? '';
    return Object.fromEntries([...spec.matchAll(/Key=([^,]+),Value=([^,}\]]+)/g)].map((m) => [m[1], m[2]]));
  };
  const matches = (item, args) => {
    const filters = args.flatMap((a, i) => (args[i - 1] === '--filters' ? [a] : []));
    return filters.every((f) => {
      const [name, value] = f.replace('Name=', '').split(',Values=');
      if (name.startsWith('tag:')) return value === '*' ? name.slice(4) in item.tags : item.tags[name.slice(4)] === value;
      return true;
    });
  };
  const add = (type, prefix, args, extra = {}) => {
    const id = idFor(prefix);
    store.push({ type, id, tags: tagsOf(args), ...extra });
    return id;
  };
  const list = (type, args) => store.filter((s) => s.type === type && !s.deleted && matches(s, args));

  async function aws(args) {
    calls.push(args);
    const command = `${args[0]} ${args[1]}`;
    if (failOn === command) throw new Error(`simulated failure of ${command}`);
    switch (command) {
      case 'ec2 create-vpc': return { Vpc: { VpcId: add('vpc', 'vpc', args) } };
      case 'ec2 create-subnet': return { Subnet: { SubnetId: add('subnet', 'subnet', args) } };
      case 'ec2 modify-subnet-attribute': return '';
      case 'ec2 create-internet-gateway': return { InternetGateway: { InternetGatewayId: add('igw', 'igw', args) } };
      case 'ec2 attach-internet-gateway': {
        store.find((s) => s.id === args[args.indexOf('--internet-gateway-id') + 1]).vpc = args[args.indexOf('--vpc-id') + 1];
        return '';
      }
      case 'ec2 describe-route-tables': return { RouteTables: [{ RouteTableId: 'rtb-main' }] };
      case 'ec2 create-route': return { Return: true };
      case 'ec2 create-security-group': return { GroupId: add('sg', 'sg', args) };
      case 'ec2 authorize-security-group-ingress': return '';
      case 'ec2 create-key-pair': return { KeyName: add('key', 'key', args), KeyMaterial: 'PRIVATE' };
      case 'ec2 run-instances': return { Instances: [{ InstanceId: add('instance', 'i', args, { launch: args }) }] };
      case 'ec2 create-tags': return '';
      case 'ec2 wait': return '';
      case 'ec2 describe-instances': {
        const hits = list('instance', args);
        if (args.includes('--instance-ids')) return { Reservations: [{ Instances: [{ InstanceId: hits[0]?.id, PublicIpAddress: '203.0.113.9' }] }] };
        return { Reservations: hits.length ? [{ Instances: hits.map((h) => ({ InstanceId: h.id, Tags: Object.entries(h.tags).map(([Key, Value]) => ({ Key, Value })) })) }] : [] };
      }
      case 'ec2 terminate-instances': for (const s of store) if (args.includes(s.id)) s.deleted = true; return '';
      case 'ec2 describe-key-pairs': return { KeyPairs: list('key', args).map((k) => ({ KeyName: k.id })) };
      case 'ec2 delete-key-pair': store.find((s) => s.id === args[args.indexOf('--key-name') + 1]).deleted = true; return '';
      case 'ec2 describe-security-groups': return { SecurityGroups: list('sg', args).map((g) => ({ GroupId: g.id })) };
      case 'ec2 delete-security-group': store.find((s) => s.id === args[args.indexOf('--group-id') + 1]).deleted = true; return '';
      case 'ec2 describe-internet-gateways': return { InternetGateways: list('igw', args).map((g) => ({ InternetGatewayId: g.id, Attachments: g.vpc ? [{ VpcId: g.vpc }] : [] })) };
      case 'ec2 detach-internet-gateway': store.find((s) => s.id === args[args.indexOf('--internet-gateway-id') + 1]).vpc = null; return '';
      case 'ec2 delete-internet-gateway': store.find((s) => s.id === args[args.indexOf('--internet-gateway-id') + 1]).deleted = true; return '';
      case 'ec2 describe-subnets': return { Subnets: list('subnet', args).map((g) => ({ SubnetId: g.id })) };
      case 'ec2 delete-subnet': store.find((s) => s.id === args[args.indexOf('--subnet-id') + 1]).deleted = true; return '';
      case 'ec2 describe-vpcs': return { Vpcs: list('vpc', args).map((g) => ({ VpcId: g.id, Tags: Object.entries(g.tags).map(([Key, Value]) => ({ Key, Value })) })) };
      case 'ec2 delete-vpc': store.find((s) => s.id === args[args.indexOf('--vpc-id') + 1]).deleted = true; return '';
      default: throw new Error(`fake aws: unhandled ${command}`);
    }
  }
  return { aws, store, calls, live: () => store.filter((s) => !s.deleted) };
}

const plan = buildCloudPlan({
  region: 'ap-southeast-1',
  instanceType: 'c5.xlarge',
  pricePerHour: 0.196,
  maxHours: 3,
  maxUsd: 10,
  runId: 'nb-test',
  now: new Date('2026-12-06T09:00:00.000Z'),
  sshCidrs: ['203.0.113.5/32', '203.0.113.6/32'],
});
const options = { imageId: 'ami-1', keyFile: () => {}, sleep: async () => {} };

test('bringUp creates every tagged resource and an instance that terminates on shutdown', async () => {
  const fake = createFakeAws();
  const state = await bringUp(fake.aws, plan, options);

  assert.equal(state.publicIp, '203.0.113.9');
  assert.deepEqual(fake.live().map((s) => s.type), ['vpc', 'subnet', 'igw', 'sg', 'key', 'instance']);
  assert.ok(fake.live().every((s) => s.tags['nextrush-bench:run'] === 'nb-test'));
  assert.ok(fake.live().every((s) => s.tags['nextrush-bench:expires'] === plan.expiresAt));

  const launch = fake.store.find((s) => s.type === 'instance').launch;
  assert.equal(launch[launch.indexOf('--instance-initiated-shutdown-behavior') + 1], 'terminate');
  assert.match(launch[launch.indexOf('--user-data') + 1], /shutdown -h \+180/);
  assert.equal(launch[launch.indexOf('--metadata-options') + 1], 'HttpTokens=required');
  const nameTagCall = fake.calls.find(
    (c) => c[1] === 'create-tags' && c.some((a) => a === 'Key=Name,Value=nb-test')
  );
  assert.ok(nameTagCall, 'bringUp must set a Name tag on the instance for AWS Console visibility');

  const ingress = fake.calls.filter((c) => c[1] === 'authorize-security-group-ingress');
  assert.deepEqual(ingress.map((call) => call[call.indexOf('--cidr') + 1]), ['203.0.113.5/32', '203.0.113.6/32']);
});

test('a failure part-way through leaves nothing behind and reports the cleanup', async () => {
  const fake = createFakeAws({ failOn: 'ec2 create-security-group' });

  await assert.rejects(bringUp(fake.aws, plan, options), (error) => {
    assert.match(error.message, /simulated failure of ec2 create-security-group/);
    assert.equal(error.details.cleanup.remaining, 0);
    return true;
  });
  assert.deepEqual(fake.live(), []);
});

test('tearDown removes everything for the run, is safe to repeat, and proves nothing remains', async () => {
  const fake = createFakeAws();
  await bringUp(fake.aws, plan, options);

  const first = await tearDown(fake.aws, 'nb-test', options);
  assert.equal(first.remaining, 0);
  assert.deepEqual(fake.live(), []);

  const second = await tearDown(fake.aws, 'nb-test', options);
  assert.equal(second.remaining, 0);
  assert.deepEqual(second.errors, []);
});

test('tearDown only touches the named run', async () => {
  const fake = createFakeAws();
  await bringUp(fake.aws, plan, options);
  await bringUp(fake.aws, { ...plan, runId: 'nb-other', tags: { ...plan.tags, 'nextrush-bench:run': 'nb-other' } }, options);

  await tearDown(fake.aws, 'nb-test', options);

  assert.ok(fake.live().length > 0);
  assert.ok(fake.live().every((s) => s.tags['nextrush-bench:run'] === 'nb-other'));
  assert.equal((await leftovers(fake.aws, 'nb-test')).length, 0);
  assert.ok((await leftovers(fake.aws, 'nb-other')).length > 0);
});

test('findExpiredRuns returns only runs whose expiry tag has passed', async () => {
  const fake = createFakeAws();
  await bringUp(fake.aws, plan, options);
  const later = { ...plan, runId: 'nb-later', tags: { ...plan.tags, 'nextrush-bench:run': 'nb-later', 'nextrush-bench:expires': '2026-12-07T09:00:00.000Z' } };
  await bringUp(fake.aws, later, options);

  const expired = await findExpiredRuns(fake.aws, new Date('2026-12-06T13:00:00.000Z'));

  assert.deepEqual(expired, ['nb-test']);
});
