# Cron & Scheduling (`@nextrush/schedule`)

Use `@nextrush/schedule` for DST-aware cron scheduling, broker-safe `Occurrence.id` identity, multi-tenant binding, and safe `Extension.onServe()` activation. Do **not** build a custom retry/DLQ broker inside NextRush — hand off to BullMQ, Redis, AWS SQS, Cloudflare Queues, or pg-boss.

## Core Rules

1. `setup()` is inert: `app.ready()`, `inspect()`, `doctor()`, and edge cold starts never start timers. Long-lived Node, Bun, and Deno servers activate timers via `Extension.onServe()`.
2. Specify `dayMatch: 'any' | 'all'` whenever both day-of-month and day-of-week are restricted (`SCHEDULE_AMBIGUOUS_DAY`).
3. Use `tz: 'UTC'` or an explicit IANA zone (`'Asia/Dhaka'`, `'Europe/Berlin'`); never rely on host `TZ`, `Etc/*`, or raw offsets.
4. No built-in retries, backoff, DLQ, or persistence — inline runs are at-most-once per process. With `dispatch`, delivery follows your broker.

## Single Node

```ts
import { serve } from '@nextrush/adapter-node';
import { createSchedule } from '@nextrush/schedule';
import { createApp } from 'nextrush';

const app = createApp();
const schedule = createSchedule({ tz: 'Asia/Dhaka' });
schedule.cron('cleanup', '0 3 * * *', ({ signal }) => purgeSessions({ signal }));
app.extend(schedule);
await serve(app, { port: 3000, gracefulShutdown: true });
```

## BullMQ / Redis

```ts
const schedule = createSchedule({
  dispatch: (o) => queue.add(o.job, o, { jobId: o.id, attempts: 5 }),
});
schedule.cron('rollup', '*/5 * * * *', (run) => rollup(run.scheduledAt, run.id));
new Worker('jobs', (job) => schedule.execute(job.data), { connection });
app.extend(schedule);
```

## AWS EventBridge + SQS FIFO

```ts
const schedule = createSchedule({
  trigger: { everyMs: 60_000 },
  dispatch: (o) =>
    sqs.send(
      new SendMessageCommand({
        QueueUrl,
        MessageBody: JSON.stringify(o),
        MessageDeduplicationId: o.id,
        MessageGroupId: o.tenantId ?? o.job,
      }),
    ),
});
schedule.cron('invoices', '0 2 * * *', (run) => sendInvoices({ idempotencyKey: run.id }));
export const heartbeat = (event: { time: string }) => schedule.tick({ at: event.time });
```

## Cloudflare Cron + Queues

```ts
const schedule = createSchedule({ trigger: { everyMs: 60_000 } });
schedule.cron('digest', '0 9 * * MON-FRI', (run) => sendDigest(run.id), { tz: 'Europe/Berlin' });
export default {
  scheduled: (c: ScheduledController, env: Env) =>
    schedule.tick({ at: c.scheduledTime, dispatch: (o) => env.JOBS.send(o) }),
  queue: (batch: MessageBatch) =>
    Promise.all(batch.messages.map((m) => schedule.execute(m.body).then(() => m.ack(), () => m.retry()))),
};
```

## Multi-Tenant

```ts
const schedule = createSchedule({
  tenants: { resolve: findActiveTenant, run: (tenant, fn) => tenantScope.run(tenant, fn) },
});
schedule.cron('digest', 'external', (run) => sendDigest(run.tenantId, run.key, run.id), { scope: 'tenant' });
```

## AX & Testing

- `schedule.inspect()` — clock-free sorted JSON snapshot (also surfaced in `buildApplicationModel()`, `inspect()`, and `doctor()` via `[INSPECT_PROVIDER]` / `[DOCTOR_PROVIDER]`).
- `schedule.explain(job, { from, count })` — dry-run up to 100 runs with UTC/local times, offsets, and DST adjustments.
- `createTestSchedule({ now })` from `@nextrush/schedule/testing` for deterministic virtual-clock tests.
