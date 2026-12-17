import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const REPO_ROOT = resolve(import.meta.dir, '../..');

describe('.github/workflows/security.yml', () => {
  it('does not define env vars on the OSSF Scorecard job or workflow level when publish_results is enabled', () => {
    const raw = readFileSync(join(REPO_ROOT, '.github/workflows/security.yml'), 'utf8');
    const doc = Bun.YAML.parse(raw) as {
      env?: Record<string, unknown>;
      jobs?: {
        scorecard?: {
          env?: Record<string, unknown>;
          steps?: Array<{ uses?: string; with?: { publish_results?: boolean } }>;
        };
      };
    };

    const scorecardJob = doc.jobs?.scorecard;
    expect(scorecardJob).toBeDefined();
    const publishes = scorecardJob?.steps?.some(
      (s) => s.uses?.startsWith('ossf/scorecard-action') && s.with?.publish_results === true,
    );
    if (publishes) {
      expect(doc.env).toBeUndefined();
      expect(scorecardJob?.env).toBeUndefined();
    }
  });
});
