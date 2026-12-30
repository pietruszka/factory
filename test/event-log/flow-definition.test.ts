import { expect, test } from 'vitest';

import { FLOWS, type FlowDefinition } from '../../src/event-log/flow-definition.js';
import { phasesOf } from '../../src/event-log/schema.js';

const phases = (flow: FlowDefinition) => flow.stages.flatMap((stage) => stage.phases);
const stepIds = (flow: FlowDefinition) => flow.stages.flatMap((stage) => stage.steps.map((step) => step.id));

test('flow A goes through its nine phases in order', () => {
  expect(phases(FLOWS.A)).toEqual([
    'preflight',
    'routing',
    'planning',
    'awaiting_approval',
    'building',
    'gating',
    'verifying',
    'reviewing',
    'opening_pr',
  ]);
});

test('flow E reproduces the bug between the approval and the build', () => {
  expect(phases(FLOWS.E)).toEqual([
    'preflight',
    'routing',
    'planning',
    'awaiting_approval',
    'reproducing',
    'building',
    'gating',
    'verifying',
    'reviewing',
    'opening_pr',
  ]);
});

test.each(['A', 'C', 'E', 'F', 'H'] as const)('flow %s has the phases the run state machine moves through', (flow) => {
  expect(phases(FLOWS[flow])).toEqual(phasesOf(flow));
});

test('flow B stops at routing', () => {
  expect(phases(FLOWS.B)).toEqual(['preflight', 'routing']);
});

test.each(Object.entries<FlowDefinition>(FLOWS))('flow %s names each step once and goes back only to an earlier step', (_, flow) => {
  const ids = stepIds(flow);
  expect(new Set(ids).size).toBe(ids.length);
  const late = flow.stages
    .flatMap((stage) => stage.steps)
    .filter((step) => step.backTo !== undefined && !ids.slice(0, ids.indexOf(step.id)).includes(step.backTo));
  expect(late).toEqual([]);
});
