const MAX_HOURS = 24 * 30;
const MAX_TIBBER_GAP_MS = 15 * 60 * 1000;
const MAX_GROHE_GAP_MS = 35 * 60 * 1000;
const MAX_ALIGNMENT_SKEW_MS = 8 * 60 * 1000;
const PRESSURE_CHANGE_BAR = 0.15;
const MIN_POWER_STEP_W = 100;

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function timestamp(value) {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function normalizeTibber(samples) {
  return (Array.isArray(samples) ? samples : [])
    .filter(sample => sample && finite(sample.power))
    .map(sample => ({
      at: timestamp(sample.timestamp ?? sample.sourceAt),
      receivedAt: timestamp(sample.receivedAt),
      power: sample.power,
    }))
    .filter(sample => sample.at !== null)
    .sort((a, b) => a.at - b.at);
}

function normalizeGrohe(samples) {
  return (Array.isArray(samples) ? samples : [])
    .filter(sample => sample && ['pressure', 'flowrate'].includes(sample.parameterId) && finite(sample.value))
    .map(sample => ({
      at: timestamp(sample.sourceAt ?? sample.timestamp),
      receivedAt: timestamp(sample.receivedAt),
      parameterId: sample.parameterId,
      value: sample.value,
    }))
    .filter(sample => sample.at !== null)
    .sort((a, b) => a.at - b.at);
}

function nearest(samples, at, maxSkewMs) {
  let best = null;
  let distance = Infinity;
  for (const sample of samples) {
    const nextDistance = Math.abs(sample.at - at);
    if (nextDistance < distance) {
      best = sample;
      distance = nextDistance;
    }
    if (sample.at > at && nextDistance > distance) break;
  }
  return best && distance <= maxSkewMs ? {...best, skewMs: distance} : null;
}

function medianPower(samples, at, direction) {
  const window = samples.filter(sample => direction === 'before'
    ? sample.at < at && at - sample.at <= 20 * 60 * 1000
    : sample.at > at && sample.at - at <= 20 * 60 * 1000);
  return median(window.slice(direction === 'before' ? -4 : 0, direction === 'before' ? undefined : 4).map(item => item.power));
}

export function analyzeWaterSystemLoad({tibberSamples = [], groheSamples = [], hours = 24, now = Date.now()} = {}) {
  const boundedHours = Math.max(1, Math.min(MAX_HOURS, Number(hours) || 24));
  const since = now - boundedHours * 3600000;
  const tibber = normalizeTibber(tibberSamples).filter(sample => sample.at >= since);
  const grohe = normalizeGrohe(groheSamples).filter(sample => sample.at >= since);
  const pressures = grohe.filter(sample => sample.parameterId === 'pressure');
  const flows = grohe.filter(sample => sample.parameterId === 'flowrate');
  const latestTibber = tibber.at(-1) ?? null;
  const latestPressure = pressures.at(-1) ?? null;
  const latestFlow = flows.at(-1) ?? null;

  const pressureEvents = [];
  for (let index = 1; index < pressures.length; index += 1) {
    const previous = pressures[index - 1];
    const current = pressures[index];
    const gapMs = current.at - previous.at;
    if (gapMs <= 0 || gapMs > MAX_GROHE_GAP_MS) continue;
    const deltaBar = current.value - previous.value;
    if (Math.abs(deltaBar) < PRESSURE_CHANGE_BAR) continue;
    const beforePower = medianPower(tibber, previous.at, 'before');
    const afterPower = medianPower(tibber, current.at, 'after');
    const alignedBefore = nearest(tibber, previous.at, MAX_ALIGNMENT_SKEW_MS);
    const alignedAfter = nearest(tibber, current.at, MAX_ALIGNMENT_SKEW_MS);
    const flow = nearest(flows, current.at, MAX_ALIGNMENT_SKEW_MS);
    pressureEvents.push({
      type: deltaBar > 0 ? 'pressure_recovery_candidate' : 'pressure_drop',
      startedAt: new Date(previous.at).toISOString(),
      observedAt: new Date(current.at).toISOString(),
      pressureBeforeBar: previous.value,
      pressureAfterBar: current.value,
      pressureDeltaBar: Number(deltaBar.toFixed(2)),
      gapMinutes: Number((gapMs / 60000).toFixed(1)),
      powerBeforeW: beforePower === null ? null : Math.round(beforePower),
      powerAfterW: afterPower === null ? null : Math.round(afterPower),
      powerDeltaW: beforePower === null || afterPower === null ? null : Math.round(afterPower - beforePower),
      tibberAligned: Boolean(alignedBefore && alignedAfter),
      flowrateLMin: flow?.value ?? null,
      interpretation: deltaBar > 0
        ? 'Tryckåterhämtning; kan sammanfalla med pumpdrift men bevisar den inte.'
        : 'Tryckfall; kan bero på vattenuttag eller annan förändring i systemet.',
    });
  }

  const stablePressurePowerSteps = [];
  for (let index = 1; index < tibber.length; index += 1) {
    const previous = tibber[index - 1];
    const current = tibber[index];
    const gapMs = current.at - previous.at;
    if (gapMs <= 0 || gapMs > MAX_TIBBER_GAP_MS) continue;
    const deltaW = current.power - previous.power;
    if (Math.abs(deltaW) < MIN_POWER_STEP_W) continue;
    const pressureBefore = nearest(pressures, previous.at, MAX_ALIGNMENT_SKEW_MS);
    const pressureAfter = nearest(pressures, current.at, MAX_ALIGNMENT_SKEW_MS);
    if (!pressureBefore || !pressureAfter) continue;
    const pressureDelta = pressureAfter.value - pressureBefore.value;
    if (Math.abs(pressureDelta) >= PRESSURE_CHANGE_BAR) continue;
    const flow = nearest(flows, current.at, MAX_ALIGNMENT_SKEW_MS);
    stablePressurePowerSteps.push({
      observedAt: new Date(current.at).toISOString(),
      powerBeforeW: Math.round(previous.power),
      powerAfterW: Math.round(current.power),
      powerDeltaW: Math.round(deltaW),
      pressureDeltaBar: Number(pressureDelta.toFixed(2)),
      flowrateLMin: flow?.value ?? null,
      interpretation: 'Effektsteg med ungefär stabilt tryck; kan vara Radonett från bufferten men även annan samtidig last.',
    });
  }

  const latestTibberAgeMs = latestTibber ? Math.max(0, now - latestTibber.at) : null;
  const latestPressureAgeMs = latestPressure ? Math.max(0, now - latestPressure.at) : null;
  const latestFlowAgeMs = latestFlow ? Math.max(0, now - latestFlow.at) : null;
  const tibberFresh = latestTibberAgeMs !== null && latestTibberAgeMs <= 10 * 60 * 1000;
  const pressureFresh = latestPressureAgeMs !== null && latestPressureAgeMs <= MAX_GROHE_GAP_MS;
  const flowFresh = latestFlowAgeMs !== null && latestFlowAgeMs <= MAX_GROHE_GAP_MS;

  return {
    consumer: 'Vattenpump + Radonett',
    source: 'Estimated Loads',
    readOnly: true,
    mode: 'observation',
    calibrated: false,
    estimateAvailable: false,
    label: 'Uppskattning – inte direkt elmätning',
    hours: boundedHours,
    generatedAt: new Date(now).toISOString(),
    quality: tibberFresh && pressureFresh ? 'observation_data_available'
      : tibber.length || pressures.length ? 'incomplete_or_stale' : 'no_data',
    message: 'Observationsläge: inga watt- eller kWh-värden uppskattas innan verkliga driftmönster har verifierats.',
    coverage: {
      tibberSamples: tibber.length,
      grohePressureSamples: pressures.length,
      groheFlowSamples: flows.length,
      latestTibberAt: latestTibber ? new Date(latestTibber.at).toISOString() : null,
      latestPressureAt: latestPressure ? new Date(latestPressure.at).toISOString() : null,
      latestFlowAt: latestFlow ? new Date(latestFlow.at).toISOString() : null,
      latestTibberAgeMinutes: latestTibberAgeMs === null ? null : Number((latestTibberAgeMs / 60000).toFixed(1)),
      latestPressureAgeMinutes: latestPressureAgeMs === null ? null : Number((latestPressureAgeMs / 60000).toFixed(1)),
      latestFlowAgeMinutes: latestFlowAgeMs === null ? null : Number((latestFlowAgeMs / 60000).toFixed(1)),
      tibberFresh,
      pressureFresh,
      flowFresh,
    },
    observations: {
      pressureEvents: pressureEvents.slice(-50),
      stablePressurePowerSteps: stablePressurePowerSteps.slice(-50),
      pressureEventCount: pressureEvents.length,
      stablePressurePowerStepCount: stablePressurePowerSteps.length,
    },
    thresholds: {
      pressureChangeBar: PRESSURE_CHANGE_BAR,
      minimumPowerStepW: MIN_POWER_STEP_W,
      maxGroheGapMinutes: MAX_GROHE_GAP_MS / 60000,
      maxTibberGapMinutes: MAX_TIBBER_GAP_MS / 60000,
      maxAlignmentSkewMinutes: MAX_ALIGNMENT_SKEW_MS / 60000,
      note: 'Detektionströsklar för att hitta observationer, inte bevis på att pump eller Radonett är igång.',
    },
  };
}
