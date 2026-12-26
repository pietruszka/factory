import { join } from 'node:path';

import type { Config } from '../config/schema.js';
import type { Budget } from '../cost/budget.js';
import type { AcCheck } from '../plan/contract.js';
import type { Run } from '../session/run.js';
import type { StoredTest } from '../verify/verifier.js';
import { runGate, type GateName, type GateResult, type GateRunner } from './gate.js';

export const GATE_ORDER = ['lint', 'typecheck', 'test', 'build', 'e2e'] as const;

export interface ConfiguredGate {
  name: GateName;
  command: string;
}

export interface FailedGate {
  name: GateName;
  note: string;
  output: string;
}

export interface GateSuite {
  readonly gates: readonly ConfiguredGate[];
  runAll(): Promise<FailedGate | undefined>;
  /** Every gate, red or not (flow F). */
  runEvery(): Promise<GateResult[]>;
  fixPrompt(failed: FailedGate): string;
  latestTestRows(): StoredTest[] | undefined;
  isTestReportMissing(checks: readonly AcCheck[]): boolean;
}

/** Ceiling for one gate command, before the run's remaining wall-clock. */
export const GATE_TIMEOUT_MS = 600_000;
const FIX_OUTPUT_CAP = 8000;
const CUT_MARKER = '[earlier output cut; last 8000 characters follow]';

function configuredGates(config: Config): ConfiguredGate[] {
  const gates: ConfiguredGate[] = [];
  for (const name of GATE_ORDER) {
    const command = config.gates[name];
    if (command === undefined || command === null || command === '') continue;
    gates.push({ name, command });
  }
  return gates;
}

/** One run's configured gates: the round, the timeout cap, the fix prompt, and the latest test rows. */
export function openGateSuite(
  run: Run,
  input: { config: Config; worktree: string; budget: Budget; gateRun: GateRunner },
): GateSuite {
  const gates = configuredGates(input.config);
  const cwd = join(input.worktree, input.config.gates_cwd);

  const runOne = (gate: ConfiguredGate): Promise<GateResult> =>
    runGate({
      ...run.context,
      repo: run.repo,
      ticket: run.ticket,
      runId: run.runId,
      gate: gate.name,
      command: gate.command,
      cwd,
      timeoutMs: Math.min(GATE_TIMEOUT_MS, input.budget.remainingMs()),
      run: input.gateRun,
      reportPath: gate.name === 'test' ? (input.config.gates.test_report ?? undefined) : undefined,
    });

  return {
    gates,
    async runAll() {
      for (const gate of gates) {
        const result = await runOne(gate);
        if (!result.ok) return { name: gate.name, note: result.note, output: result.output };
      }
      return undefined;
    },
    async runEvery() {
      const results: GateResult[] = [];
      for (const gate of gates) results.push(await runOne(gate));
      return results;
    },
    fixPrompt(failed) {
      const output = failed.output.length <= FIX_OUTPUT_CAP
        ? failed.output
        : `${CUT_MARKER}\n${failed.output.slice(failed.output.length - FIX_OUTPUT_CAP)}`;
      return [
        `Gate gates.${failed.name} failed.`,
        `Reason: ${failed.note}.`,
        'Output:',
        output,
        'Fix the failure. Change only allowed paths. Do not edit a frozen test.',
      ].join('\n');
    },
    latestTestRows() {
      const rows = run.context.reader.query(
        `SELECT c.item AS item, c.ok AS ok, c.note AS note
           FROM check_rows c
           JOIN events e ON e.id = c.event_id
          WHERE e.run_id = ?
            AND e.type = 'gate'
            AND c.event_id = (
              SELECT c2.event_id
                FROM check_rows c2
                JOIN events e2 ON e2.id = c2.event_id
               WHERE e2.run_id = ? AND e2.type = 'gate' AND c2.item = 'gates.test'
               ORDER BY c2.id DESC
               LIMIT 1
            )
          ORDER BY c.id`,
        run.runId,
        run.runId,
      );
      if (rows.length === 0) return undefined;
      return rows.map((row) => ({
        item: String(row.item),
        ok: Number(row.ok) === 1,
        note: row.note === null || row.note === undefined ? null : String(row.note),
      }));
    },
    isTestReportMissing(checks) {
      return (input.config.gates.test_report === undefined || input.config.gates.test_report === null)
        && checks.some((check) => check.test !== undefined);
    },
  };
}
