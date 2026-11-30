import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeWaterSystemLoad} from '../water-system-estimator.mjs';

const base = Date.parse('2026-11-30T10:00:00Z');
const iso = minutes => new Date(base + minutes * 60000).toISOString();
const tibber = values => values.map(([minute, power]) => ({timestamp: iso(minute), receivedAt: iso(minute), power}));
const grohe = values => values.flatMap(([minute, pressure, flow = 0]) => [
  {parameterId: 'pressure', sourceAt: iso(minute), receivedAt: iso(minute), value: pressure, unit: 'bar'},
  {parameterId: 'flowrate', sourceAt: iso(minute), receivedAt: iso(minute), value: flow, unit: 'L/min'},
]);

test('returns observation mode and never fabricates a power or energy estimate', () => {
  const result = analyzeWaterSystemLoad({
    tibberSamples: tibber([[0, 500], [5, 800]]),
    groheSamples: grohe([[0, 4.0], [5, 4.0]]),
    now: base + 5 * 60000,
  });
  assert.equal(result.mode, 'observation');
  assert.equal(result.calibrated, false);
  assert.equal(result.estimateAvailable, false);
  assert.equal(result.estimatedPowerW, undefined);
  assert.equal(result.estimatedEnergyKWh, undefined);
});

test('flags pressure recovery with aligned power evidence as a candidate only', () => {
  const result = analyzeWaterSystemLoad({
    tibberSamples: tibber([[-15, 500], [-10, 520], [-5, 700], [5, 900], [10, 950]]),
    groheSamples: grohe([[-5, 3.2], [0, 4.1]]),
    now: base + 10 * 60000,
  });
  const event = result.observations.pressureEvents[0];
  assert.equal(event.type, 'pressure_recovery_candidate');
  assert.equal(event.pressureDeltaBar, 0.9);
  assert.equal(event.powerDeltaW, 415);
  assert.match(event.interpretation, /bevisar den inte/);
});

test('stable pressure plus a power step is only a possible buffer-operation clue', () => {
  const result = analyzeWaterSystemLoad({
    tibberSamples: tibber([[0, 400], [5, 650]]),
    groheSamples: grohe([[0, 4.0], [5, 4.05]]),
    now: base + 5 * 60000,
  });
  assert.equal(result.observations.stablePressurePowerStepCount, 1);
  assert.match(result.observations.stablePressurePowerSteps[0].interpretation, /annan samtidig last/);
});

test('does not bridge large Tibber or GROHE sample gaps', () => {
  const result = analyzeWaterSystemLoad({
    tibberSamples: tibber([[0, 400], [40, 900]]),
    groheSamples: grohe([[0, 3.0], [40, 4.0]]),
    hours: 2,
    now: base + 40 * 60000,
  });
  assert.equal(result.observations.pressureEventCount, 0);
  assert.equal(result.observations.stablePressurePowerStepCount, 0);
});

test('marks missing or stale provider samples as incomplete', () => {
  const result = analyzeWaterSystemLoad({
    tibberSamples: tibber([[0, 400]]),
    groheSamples: grohe([[0, 3.5]]),
    now: base + 60 * 60000,
  });
  assert.equal(result.quality, 'incomplete_or_stale');
  assert.equal(result.coverage.tibberFresh, false);
  assert.equal(result.coverage.pressureFresh, false);
});

test('accepts empty input and reports no data without inventing off state', () => {
  const result = analyzeWaterSystemLoad({now: base});
  assert.equal(result.quality, 'no_data');
  assert.equal(result.estimateAvailable, false);
  assert.equal(result.currentState, undefined);
});
