**NextRush | Package documentation**

# `@nextrush/schedule`

> Decide when cron jobs are due in any IANA time zone, then run them in-process or hand them to your queue.

Part of [NextRush](https://nextrush.dev/), a TypeScript-first backend framework.

[Website](https://nextrush.dev/) | [Documentation](https://nextrush.dev/docs) | [Source](https://github.com/0xTanzim/nextrush)

## Install

```bash
npm install @nextrush/schedule
```

## Quick start

```ts
import { createSchedule } from '@nextrush/schedule';

const schedule = createSchedule({ tz: 'Asia/Dhaka' });
schedule.cron('cleanup', '0 3 * * *', ({ id }) => console.log('cleanup', id));

console.log(schedule.explain('cleanup', { count: 3 }).entries);
await schedule.trigger('cleanup');
```

`explain()` previews the next three runs. `trigger()` runs the latest due occurrence now.

## Recipes

The recipes omit imports, broker clients, and your application functions.

### Single node

```ts
const app = createApp();
const schedule = createSchedule({ tz: 'Asia/Dhaka' });
schedule.cron('cleanup', '0 3 * * *', ({ signal }) => purgeSessions({ signal }));
app.extend(schedule);
await serve(app, { port: 3000, gracefulShutdown: true });
```

The timer starts when a long-lived server begins listening, on NextRush versions whose core and adapter call `Extension.onServe()`. `app.ready()` alone never starts it. On other hosts call `schedule.start()` and `await schedule.stop()`.

### BullMQ / Redis

```ts
const schedule = createSchedule({ dispatch: (o) => queue.add(o.job, o, { jobId: o.id, attempts: 5 }) });
schedule.cron('rollup', '*/5 * * * *', (run) => rollup(run.scheduledAt, run.id));
new Worker('jobs', (job) => schedule.execute(job.data), { connection });
app.extend(schedule);
```

To run inline on several replicas without a queue, use `claim` instead of `dispatch`:

```ts
const claim = async (o, ttl) => (await redis.set(o.id, '1', 'PX', ttl, 'NX')) === 'OK';
```

### AWS EventBridge + SQS FIFO

```ts
const schedule = createSchedule({ trigger: { everyMs: 60_000 }, dispatch: (o) => sqs.send(new SendMessageCommand({
  QueueUrl, MessageBody: JSON.stringify(o), MessageDeduplicationId: o.id, MessageGroupId: o.job })) });
schedule.cron('invoices', '0 2 * * *', (run) => sendInvoices({ idempotencyKey: run.id }));
export const heartbeat = (event) => schedule.tick({ at: event.time });
export const worker = async (event) => ({ batchItemFailures: (await Promise.all(event.Records.map((m) =>
  Promise.resolve().then(() => schedule.execute(JSON.parse(m.body))).then(() => [], () => [{ itemIdentifier: m.messageId }])))).flat() });
```

Invoke `heartbeat` every minute and enable `ReportBatchItemFailures` on the SQS event source mapping.

### Cloudflare Cron + Queues

```ts
const schedule = createSchedule({ trigger: { everyMs: 60_000 } });
schedule.cron('digest', '0 9 * * MON-FRI', (run) => sendDigest(run.id), { tz: 'Europe/Berlin' });
export default {
  scheduled: (c, env) => schedule.tick({ at: c.scheduledTime, dispatch: (o) => env.JOBS.send(o) }),
  queue: (batch) => Promise.all(batch.messages.map((m) => schedule.execute(m.body).then(() => m.ack(), () => m.retry()))),
};
```

### Multi-tenant

```ts
const schedule = createSchedule({ tenants: { resolve: findActiveTenant, run: (tenant, fn) => scope.run(tenant, fn) } });
schedule.cron('digest', 'external', (run) => sendDigest(run.tenantId, run.key, run.id), { scope: 'tenant' });
schedule.cron('sweep', '* * * * *', async ({ scheduledAt }) => {
  for (const s of await db.dueSchedules(scheduledAt, 500)) {
    await schedule.trigger('digest', { at: s.dueAt, tenantId: s.tenantId, key: s.id, tz: s.tz });
    await db.advance(s.id, s.dueAt, parseCron(s.cron, { tz: s.tz }).next(scheduledAt).at);
  }
});
```

`findActiveTenant` runs before every handler call and returns a tenant with a matching `tenantId`, or `null` for inactive tenants. `scope.run` receives `undefined` for global jobs and must open a fresh scope that hides any tenant inherited from the caller.

## Public interface

| Export | Purpose |
| --- | --- |
| `createSchedule(options?)` | Create a scheduler |
| `parseCron(expr, { tz, dayMatch })` | Pure `next(after)` and `previous(atOrBefore)` |
| `validateOccurrenceMessage(msg)` | Validate an envelope and recompute its id |
| `ScheduleError` | Error with `code`, `status`, and `fix` |
| `createTestSchedule`, `createManualClock` | Deterministic testing from `@nextrush/schedule/testing` |

- `cron(job, when, handler, options?)` registers a job and returns the scheduler.
- `tick({ at, since, dispatch, signal })` runs the latest occurrence per job in `(since, at]`.
- `trigger(job, { at, tenantId, key, tz, dispatch, signal })` runs one occurrence. Calendar jobs snap back to the latest slot. `'external'` jobs use `at` exactly.
- `execute(message, { signal })` consumes a dispatched envelope and rethrows failures for broker retry.
- `start()` and `stop()` control the timer. After `stop()`, new work is rejected until `start()`.
- `inspect()` returns a sorted snapshot. `explain(job, { from, count })` previews up to 100 runs (default 5).

## Configuration

Scheduler options: `tz` (`'UTC'`), `trigger` (`'auto'`, `'manual'`, or `{ everyMs }`), `claim`, `dispatch`, `tenants`, `needs`, `drainTimeoutMs` (`10000`), `onEvent`.

Job options: `tz`, `overlap` (`'skip'` or `'allow'`), `missed` (`'once'` or `'skip'`), `timeoutMs`, `dayMatch` (`'any'` or `'all'`), `scope` (`'global'` or `'tenant'`).

`when` accepts five-field cron, `@hourly`, `@daily`, `@weekly`, `@monthly`, `@yearly`, `{ everyMs }` (at least 1000), or `'external'`.

## Behaviour

- **DST.** Expressions with `*` or a step in the minute or hour field are `interval`: skipped times are dropped and repeated times run twice. Other expressions are `fixed`: a skipped time runs at the transition and a repeated time runs once.
- **Missed runs.** `'once'` runs only the latest due occurrence. `'skip'` drops an occurrence that is at least 60 seconds late, or one heartbeat late if that is longer. `trigger()` ignores this policy.
- **Default tick window.** `since` defaults to one heartbeat before `at`, or 60 seconds outside heartbeat mode. An omitted `at` is rounded down to that period.
- **Overlap.** The guard covers inline runs of the same job, tenant, and key.
- **Timeout.** `timeoutMs` aborts `run.signal` and fails with `SCHEDULE_TIMEOUT`. The overlap guard stays held until the handler settles.
- **Claims.** TTL is the gap to the next run plus one hour, capped at 35 days. `'external'` jobs use 35 days. Claims are never released, and claim errors stop the run.
- **Shutdown.** Signals abort at 75% of the drain budget. Runs still active at the end produce a `SCHEDULE_DRAIN_TIMEOUT` event.
- **Tenants.** Tenant jobs run only through `trigger()` and `execute()`.

## Testing

```ts
import { createTestSchedule } from '@nextrush/schedule/testing';

const { schedule, clock, events } = createTestSchedule({ now: '2026-01-01T00:00:00Z' });
schedule.cron('ping', '* * * * *', () => undefined);
schedule.start();
await clock.advance(180_000);
console.log(events.length); // 3
await schedule.stop();
```

## Errors

Every `ScheduleError` carries a `fix`. Common codes are `SCHEDULE_INVALID_CRON`, `SCHEDULE_AMBIGUOUS_DAY` (set `dayMatch`), `SCHEDULE_UNREACHABLE_DATE`, `SCHEDULE_INVALID_TZ`, `SCHEDULE_TICK_FAILED` (see `error.cause`), and `SCHEDULE_STOPPED`.

## Limitations

- No built-in retries, persistence, or run history. Inline runs are at-most-once per process.
- No seconds field, Quartz syntax, `Etc/*` zones, or raw offsets.
- `Occurrence.id` detects corruption only. Restrict who can write to your broker, and authenticate any route that calls `trigger()`.
- The source uses Web APIs only. The test suite runs on Node.js (24 or later required).

## Architecture

See the [architecture document](https://github.com/0xTanzim/nextrush/blob/main/packages/extensions/schedule/ARCHITECTURE.md).

## License

MIT
