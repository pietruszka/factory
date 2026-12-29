import { appendFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'vitest';

import { DEFAULT_MODELS } from '../../src/config/models.js';
import { preflight, type PreflightOptions } from '../../src/preflight/preflight.js';
import { cleanupEventLogTest } from '../support/event-log.js';
import {
  agentAndSpend,
  catalogSpy,
  NOTHING_STARTED,
  preflightFixture,
  probe,
  refusal,
  refusalOf,
} from '../support/preflight.js';

afterEach(cleanupEventLogTest);

const UI_YAML = 'ui:\n  dev_server: npm run dev\n  url: http://127.0.0.1:5173\n  port: 5173\n  viewports:\n    - { name: phone, width: 40, height: 40 }\n';

describe('the preflight result as an event', () => {
  test('given a run in preflight, a passing preflight appends a preflight event with no cost, leaves the stored status as preflight, and does not start an agent', async () => {
    const fx = preflightFixture();

    const result = await preflight(fx.options());

    const events = fx.events('preflight');
    expect(result).toMatchObject({ ok: true });
    expect(events).toHaveLength(1);
    expect(events[0]?.cost_usd).toBeNull();
    expect(events[0]?.payload_json).not.toBeNull();
    expect(fx.status()).toBe('preflight');
    expect(agentAndSpend(fx)).toEqual(NOTHING_STARTED);
  });

  test('a config_drift failure moves the run to config_drift and still records the preflight event, with no agent and no spend', async () => {
    const fx = preflightFixture({ install: 'npm run setup' });

    const error = await refusalOf(preflight(fx.options()));

    const events = fx.events('preflight');
    expect(error).toMatchObject(refusal('config_drift'));
    expect(fx.status()).toBe('config_drift');
    expect(events).toHaveLength(1);
    expect(events[0]?.cost_usd).toBeNull();
    expect(agentAndSpend(fx)).toEqual(NOTHING_STARTED);
  });

  test('a node, git, model or protected_folder failure moves the run to refused and still records the preflight event', async () => {
    const opencodeModels = {
      ...DEFAULT_MODELS,
      builder: { cli: 'opencode', model: 'cursor-acp/gpt-5.3-codex-high', family: 'gpt' },
      planner: { cli: 'opencode', model: 'cursor-acp/gpt-5.3-codex-high', family: 'gpt' },
    };
    const cases = [
      { code: 'node_too_old', fixture: () => preflightFixture(), override: { probe: probe('v22.12.0') } },
      {
        code: 'git_too_old',
        fixture: () => preflightFixture(),
        override: { probe: probe('v24.1.0', async () => 'git version 2.39.5') },
      },
      {
        code: 'model_not_accepted_by_cli',
        fixture: () => preflightFixture(),
        override: { loadCatalog: catalogSpy({ 'cursor-agent': [] }).loadCatalog },
      },
      {
        code: 'protected_folder',
        fixture: () => preflightFixture({ models: opencodeModels }),
        override: {
          loadCatalog: catalogSpy({
            opencode: ['cursor-acp/gpt-5.3-codex-high'],
            'cursor-agent': ['claude-opus-5-5-high', 'gpt-5.3-codex-high'],
          }).loadCatalog,
        },
      },
    ];

    for (const { code, fixture, override } of cases) {
      const fx = fixture();
      const extra: Partial<Pick<PreflightOptions, 'worktreePath'>> = {};
      if (code === 'protected_folder') {
        extra.worktreePath = join(fx.sb.tmp, 'Downloads', 'example-frontend');
      }
      const options = fx.options({ ...override, ...extra });

      const error = await refusalOf(preflight(options));

      expect(error, code).toMatchObject(refusal(code));
      expect(fx.status(), code).toBe('refused');
      expect(fx.events('preflight'), code).toHaveLength(1);
      expect(agentAndSpend(fx), code).toEqual(NOTHING_STARTED);
    }
  });

  test('a passing preflight payload omits failed and a config_drift payload puts failed last', async () => {
    const passing = preflightFixture();

    await preflight(passing.options());

    const payload = JSON.parse(String(passing.events('preflight')[0]?.payload_json));
    expect(payload).toStrictEqual({ ok: true, checks: ['toolchain', 'config', 'config_drift', 'models'] });
    expect(Object.keys(payload)).toEqual(['ok', 'checks']);
    expect(Object.hasOwn(payload, 'failed')).toBe(false);

    const drift = preflightFixture({ install: 'npm run setup' });

    const error = await refusalOf(preflight(drift.options()));

    const failedPayload = JSON.parse(String(drift.events('preflight')[0]?.payload_json));
    expect(Object.keys(failedPayload)).toEqual(['ok', 'checks', 'failed']);
    expect(failedPayload.ok).toBe(false);
    expect(failedPayload.checks).toEqual(['toolchain', 'config']);
    expect(failedPayload.failed).toStrictEqual({ code: 'config_drift', where: error.where });
  });

  test('a missing ffmpeg is a warning, not an error, and only when the repo config has ui', async () => {
    const pages = { hasVideo: () => false };
    const plain = preflightFixture();

    expect(await preflight(plain.options({ pages }))).toStrictEqual({ ok: true, checks: ['toolchain', 'config', 'config_drift', 'models'] });

    const ui = preflightFixture();
    appendFileSync(join(ui.sb.home, 'repos', 'example-frontend.yaml'), UI_YAML);

    const result = await preflight(ui.options({ pages }));

    expect(result).toMatchObject({ ok: true, warnings: [expect.stringContaining('npx playwright-core install ffmpeg')] });
    expect(JSON.parse(String(ui.events('preflight')[0]?.payload_json))).toMatchObject({ ok: true, warnings: result.warnings });
    expect(ui.status()).toBe('preflight');
    expect(await preflight(ui.dryOptions({ pages: { hasVideo: () => true } }))).not.toHaveProperty('warnings');
  });

  test('without a run, a passing preflight writes no event and leaves the stored status alone', async () => {
    const fx = preflightFixture();

    const result = await preflight(fx.dryOptions());

    expect(result).toMatchObject({ ok: true });
    expect(fx.events('preflight')).toHaveLength(0);
    expect(fx.status()).toBe('preflight');
  });
});
