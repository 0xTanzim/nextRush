import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseArgs } from '../../core/args.js';
import { UsageError } from '../../core/cli-error.js';
import { CliError, toErrorReport } from '../../core/cli-error.js';
import { EXIT } from '../../core/exit-codes.js';
import { EXIT as GATE_EXIT } from '../../gates/regression-gate.js';
import { registerDriver, unregisterDriver } from '../../drivers/index.js';
import { MAX_HOST_LOAD_AVG_AT_START } from '../../gates/publishable.js';
import { assertPublishInvocation, publishBlockers, publishForbiddenFlags } from '../../gates/publish-mode.js';
import { RUN_FLAGS, RUN_OPTIONS, describeCliOptions, renderHelp } from '../../cli/run-cli.js';

test('exit codes are one table: 0 pass, 1 failure, 2 usage, 3 environment, 4 missing tool', () => {
  assert.deepEqual({ ...EXIT }, { PASS: 0, FAILURE: 1, USAGE: 2, ENVIRONMENT: 3, MISSING_TOOL: 4 });
  assert.equal(Object.isFrozen(EXIT), true);
});

test('the regression gates reuse the shared exit-code table instead of redefining it', () => {
  assert.equal(GATE_EXIT.PASS, EXIT.PASS);
  assert.equal(GATE_EXIT.REGRESSION, EXIT.FAILURE);
  assert.equal(GATE_EXIT.USAGE, EXIT.USAGE);
  assert.equal(GATE_EXIT.ENVIRONMENT_MISMATCH, EXIT.ENVIRONMENT);
});

test('every option has a type and a real description, and names are unique', () => {
  const names = RUN_OPTIONS.map((option) => option.name);
  assert.equal(new Set(names).size, names.length);
  for (const option of RUN_OPTIONS) {
    assert.ok(option.type === 'value' || option.type === 'boolean', `${option.name}: type`);
    assert.ok(typeof option.description === 'string' && option.description.length >= 8, `${option.name}: description`);
  }
});

test('the strict parser spec is derived from the option table, aliases included', () => {
  const declared = new Set([...RUN_FLAGS.values, ...RUN_FLAGS.booleans]);
  for (const option of RUN_OPTIONS) {
    assert.ok(declared.has(option.name), `--${option.name} missing from the parser spec`);
    for (const alias of option.aliases ?? []) assert.ok(declared.has(alias), `-${alias} missing from the parser spec`);
  }
  assert.equal(declared.size, RUN_OPTIONS.length + RUN_OPTIONS.reduce((n, o) => n + (o.aliases?.length ?? 0), 0));
});

test('the new agent-facing switches are declared: --plan and --publish', () => {
  const names = RUN_OPTIONS.map((option) => option.name);
  assert.ok(names.includes('plan'));
  assert.ok(names.includes('publish'));
});

test('--help lists every option, so help can never drift from the parser', () => {
  const help = renderHelp();
  for (const option of RUN_OPTIONS) assert.ok(help.includes(`--${option.name}`), `help is missing --${option.name}`);
});

test('--help documents the exit codes', () => {
  const help = renderHelp();
  for (const [name, code] of Object.entries(EXIT)) assert.ok(help.includes(`${code}`), `help is missing exit code ${code} (${name})`);
});

test('--describe options cover every flag, including those the old hand-written list omitted', () => {
  const described = describeCliOptions();
  const byName = new Map(described.map((option) => [option.name, option]));
  for (const name of ['shuffle', 'trace-gc', 'diagnostic-saturation', 'compare', 'framework', 'duration', 'tool', 'plan', 'publish']) {
    assert.ok(byName.has(name), `--describe is missing --${name}`);
  }
  for (const option of RUN_OPTIONS) assert.equal(byName.get(option.name).type, option.type);
});

test('CliError carries a machine-readable report: code, message, fix and docs', () => {
  const error = new CliError({ code: 'E_DEMO', message: 'demo failed', fix: 'do the thing', docs: 'apps/benchmark/GUIDE.md' });
  assert.deepEqual(toErrorReport(error), {
    code: 'E_DEMO',
    message: 'demo failed',
    fix: 'do the thing',
    docs: 'apps/benchmark/GUIDE.md',
  });
});

test('toErrorReport gives an unstructured error a code instead of throwing away the message', () => {
  const report = toErrorReport(new Error('boom'));
  assert.equal(report.code, 'E_INTERNAL');
  assert.equal(report.message, 'boom');
  assert.equal(report.fix, null);
});

test('strict parse errors carry a stable code and a concrete fix', () => {
  const unknown = (() => {
    try {
      parseArgs(['--profle', 'full'], RUN_FLAGS);
    } catch (error) {
      return error;
    }
    return null;
  })();
  assert.ok(unknown instanceof UsageError);
  assert.ok(unknown instanceof CliError);
  assert.equal(toErrorReport(unknown).code, 'E_UNKNOWN_FLAG');
  assert.match(toErrorReport(unknown).fix, /--profile/);

  for (const [argv, code] of [
    [['--duration'], 'E_MISSING_VALUE'],
    [['--rotate=1'], 'E_SWITCH_TAKES_NO_VALUE'],
    [['stray'], 'E_UNEXPECTED_ARGUMENT'],
  ]) {
    assert.throws(
      () => parseArgs(argv, RUN_FLAGS),
      (error) => toErrorReport(error).code === code,
      `${argv.join(' ')} should be ${code}`
    );
  }
});

test('--publish rejects every option that changes what a publishable run measures', () => {
  const PUBLISH_FORBIDDEN_FLAGS = publishForbiddenFlags(RUN_OPTIONS);
  for (const flag of ['duration', 'runs', 'connections', 'warmup', 'scenario-warmup', 'cooldown', 'pause']) {
    assert.ok(PUBLISH_FORBIDDEN_FLAGS.includes(flag), `--${flag} must be forbidden with --publish`);
  }
  for (const flag of ['no-validate', 'no-pin', 'pin', 'client-pin', 'perf', 'trace-gc', 'shuffle', 'diagnostic-saturation', 'scenario']) {
    assert.ok(PUBLISH_FORBIDDEN_FLAGS.includes(flag), `--${flag} must be forbidden with --publish`);
  }
  for (const flag of ['profile', 'suite', 'frameworks', 'rt', 'tool', 'rotate', 'results-dir']) {
    assert.ok(!PUBLISH_FORBIDDEN_FLAGS.includes(flag), `--${flag} is allowed with --publish`);
  }
});

test('assertPublishInvocation names every offending flag in one error', () => {
  assert.throws(
    () => assertPublishInvocation({ publish: true, duration: '5s', runs: '1', 'no-validate': true }, { profileName: 'modern', baseProfile: { publishable: true }, options: RUN_OPTIONS, env: {} }),
    (error) => {
      const report = toErrorReport(error);
      return (
        error instanceof UsageError &&
        report.code === 'E_PUBLISH_OVERRIDE' &&
        report.message.includes('--duration') &&
        report.message.includes('--runs') &&
        report.message.includes('--no-validate') &&
        /remove/i.test(report.fix)
      );
    }
  );
});

test('assertPublishInvocation rejects NODE_OPTIONS in env', () => {
  assert.throws(
    () => assertPublishInvocation({ publish: true, profile: 'modern' }, { profileName: 'modern', baseProfile: { publishable: true, runs: 9 }, options: RUN_OPTIONS, env: { NODE_OPTIONS: '--max-old-space-size=4096' } }),
    (error) => {
      const report = toErrorReport(error);
      return error instanceof UsageError && report.code === 'E_PUBLISH_OVERRIDE' && report.message.includes('NODE_OPTIONS');
    }
  );
});

test('assertPublishInvocation rejects a profile that is not publishable', () => {
  assert.throws(
    () => assertPublishInvocation({ publish: true, profile: 'quick' }, { profileName: 'quick', baseProfile: { publishable: false }, options: RUN_OPTIONS, env: {} }),
    (error) => toErrorReport(error).code === 'E_PUBLISH_PROFILE'
  );
});

test('assertPublishInvocation accepts a clean invocation including isolated post-benchmark passes', () => {
  assert.doesNotThrow(() =>
    assertPublishInvocation(
      { publish: true, profile: 'modern', suite: 'core', rotate: true, 'rate-sweep': true, rates: '25,50,75', 'gc-pass': true, port: '8080' },
      { profileName: 'modern', baseProfile: { publishable: true, runs: 9 }, options: RUN_OPTIONS, env: {} }
    )
  );
});

const cleanEnvironment = () => ({
  toolName: 'wrk',
  buildFreshness: { checked: true, staleCount: 0, stale: [] },
  environmentStart: { hostLoadAvg: 0.2 },
});

test('publishBlockers is empty for a fresh build on a quiet host with a real load driver', () => {
  assert.deepEqual(publishBlockers(cleanEnvironment()), []);
});

test('publishBlockers reports a stale build as an environment failure naming the packages', () => {
  const [blocker, ...rest] = publishBlockers({
    ...cleanEnvironment(),
    buildFreshness: { checked: true, staleCount: 2, stale: ['@nextrush/core', '@nextrush/router'] },
  });
  assert.equal(rest.length, 0);
  assert.equal(blocker.code, 'E_PUBLISH_STALE_BUILD');
  assert.equal(blocker.exitCode, EXIT.ENVIRONMENT);
  assert.match(blocker.message, /@nextrush\/core/);
  assert.match(blocker.fix, /pnpm build/);
});

test('publishBlockers fails closed when build freshness could not be verified', () => {
  const codes = publishBlockers({ ...cleanEnvironment(), buildFreshness: { checked: false, error: 'no dist' } }).map((b) => b.code);
  assert.deepEqual(codes, ['E_PUBLISH_BUILD_UNVERIFIED']);
});

test('publishBlockers rejects a busy host and a missing load reading', () => {
  const busy = publishBlockers({ ...cleanEnvironment(), environmentStart: { hostLoadAvg: MAX_HOST_LOAD_AVG_AT_START + 0.01 } });
  assert.deepEqual(busy.map((b) => b.code), ['E_PUBLISH_HOST_LOAD']);
  assert.equal(busy[0].exitCode, EXIT.ENVIRONMENT);

  const unknown = publishBlockers({ ...cleanEnvironment(), environmentStart: {} });
  assert.deepEqual(unknown.map((b) => b.code), ['E_PUBLISH_HOST_LOAD']);
});

test('publishBlockers treats a non-publishable fallback as a missing load driver (exit 4), listed first', () => {
  registerDriver({ id: 'fallback-toy', run: async () => ({ rps: 1 }), capabilities: { publishable: false } });
  try {
    const blockers = publishBlockers({
      ...cleanEnvironment(),
      toolName: 'fallback-toy',
      environmentStart: { hostLoadAvg: 9 },
    });
    assert.equal(blockers[0].code, 'E_PUBLISH_TOOL');
    assert.equal(blockers[0].exitCode, EXIT.MISSING_TOOL);
    assert.equal(blockers.length, 2);
  } finally {
    unregisterDriver('fallback-toy');
  }
});

test('a newly added option is forbidden under --publish until it is tagged publishSafe', () => {
  const options = [...RUN_OPTIONS, { name: 'future-knob', type: 'value', group: 'timing', description: 'x' }];
  assert.ok(publishForbiddenFlags(options).includes('future-knob'));
  assert.throws(
    () => assertPublishInvocation({ publish: true, 'future-knob': '1' }, { profileName: 'modern', baseProfile: { publishable: true }, options, env: {} }),
    (error) => toErrorReport(error).code === 'E_PUBLISH_OVERRIDE' && /--future-knob/.test(error.message)
  );
  const safe = [...RUN_OPTIONS, { name: 'future-knob', type: 'value', group: 'output', publishSafe: true, description: 'x' }];
  assert.ok(!publishForbiddenFlags(safe).includes('future-knob'));
});

test('every selection and output option stays publish-safe and every measurement option stays forbidden', () => {
  const forbidden = new Set(publishForbiddenFlags(RUN_OPTIONS));
  for (const option of RUN_OPTIONS) {
    if (['timing', 'fairness', 'diagnostics'].includes(option.group) && !['rotate', 'gc-pass'].includes(option.name)) {
      assert.ok(forbidden.has(option.name), `--${option.name} (${option.group}) must be forbidden with --publish`);
    }
  }
});
