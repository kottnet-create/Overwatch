# Estimated load: water pump + Radonett

Status: backend observation mode implemented; not calibrated and not integrated into dashboard.
Branch: feature/grohe-water-monitoring
Date: 2026-11-30

## Goal

Estimate the combined electrical energy use of the household water pump and Radonett water treatment unit without installing a dedicated electricity meter.

Treat the pump and Radonett as **one logical estimated consumer**. Do not attempt to split their individual power or energy: the pump runs when it refills the buffer, while the Radonett can continue aerating/treating water from the buffer with the pump stopped.

The result is an approximate attribution of part of the home's measured electrical load, not an independently measured meter reading.

## Confirmed equipment behavior from the user

- GROHE Sense Guard measures water pressure downstream of the Radonett.
- When the water pump runs, the Radonett also runs.
- The Radonett can continue running from its intermediate water buffer while the pump is stopped.
- The Radonett may aerate/treat water without a visible pressure change.
- GROHE pressure is the only currently available indirect indication that the pump/Radonett system is operating even when no water is being drawn.
- The pressure signal is therefore useful context, but cannot be treated as a definitive run-state signal.
- No reliable direct electrical or pump telemetry is currently available.

## Existing data sources and implementation facts

### Tibber

The live Tibber subscription currently normalizes and stores:
- `timestamp`
- `power` (W)
- `powerProduction` (W)
- `accumulatedConsumption` (kWh)
- other optional live fields

The existing technical plan documents Tibber `power` as instantaneous consumption in W, not a signed net grid-flow value. Do not reinterpret it as signed import/export or assume it equals total site load without validating meter semantics. Use the actual normalized measurement/history path and preserve source timestamps.

### GROHE Sense Guard

The existing GROHE adapter records Guard measurements:
- `flowrate` (L/min)
- `pressure` (bar)
- `temperature_guard` (°C)

The adapter preserves provider `sourceAt` and Overwatch `receivedAt` timestamps in the shared SQLite measurement store. Guard data has a 30-minute freshness threshold in the current adapter. The collector polls at five-minute intervals, and unchanged provider timestamps are not repeatedly inserted as new source measurements.

Important consequence: the GROHE pressure signal may be too sparse to identify every short pump cycle. Never interpolate a pressure change or invent a run event between samples.

### Shared storage

Use the existing shared SQLite measurement store and its timestamp/unit/source conventions. Do not add a separate JSON history store or duplicate raw provider data.

## Operating-state model

The logical consumer has three inferred states:

1. **Pump + Radonett (combined operation)**  
   A candidate state when GROHE pressure recovery/rise indicates buffer refill and a corresponding Tibber power increase is observed. Pressure alone is not sufficient; require a plausible, time-aligned power signature before classifying with confidence.

2. **Radonett only (buffer operation)**  
   A candidate state when a repeatable electrical load signature attributable to the group is observed while GROHE pressure is stable and there is no evidence of a pump refill. This state is inferred from power-pattern learning; stable pressure does not prove that the Radonett is running.

3. **Unknown / idle candidate**  
   Use unknown whenever evidence is insufficient, stale, conflicting or overlaps with other changing loads. Only label idle when there is enough fresh evidence to support it. Unknown must not be silently converted to off.

Water draw can change pressure/flow and whole-home power independently. Periods with water use should be flagged as ambiguous unless the learned pattern can distinguish them.

## Estimation method

### Phase 1 — collect and learn, no confident estimates yet

- Align GROHE and Tibber samples using source timestamps; retain receipt timestamps for freshness diagnostics.
- Record pressure, flow, Tibber power, source ages, time alignment and inferred evidence windows.
- Build a baseline from nearby Tibber samples before/after candidate events.
- Detect candidate pressure-recovery events and compare their power delta with the baseline.
- Find repeatable power steps/patterns that occur without a pressure event; these may represent Radonett-only operation.
- Keep events as candidates until enough repeatable observations exist.
- Do not use arbitrary fixed wattage assumptions or infer energy from a single instantaneous sample.

### Phase 2 — calibrated estimates

When repeatable patterns exist:
- Estimate combined-group incremental power relative to the contemporaneous baseline.
- Maintain separate learned profiles for combined pump + Radonett and Radonett-only operation, if the data supports them.
- Integrate valid estimated power over time to obtain kWh. Respect gaps and stale samples; do not extend a run across an unsupported gap.
- Store derived estimates separately from raw measurements, with model version, input sample references/time range, confidence/quality and assumptions.
- Recalculate only from recorded inputs; do not modify source measurements.

If the data cannot reliably distinguish the consumer from other simultaneous loads, show a broad estimate or unknown rather than a precise-looking number.

## Avoid double counting

- Tibber's whole-home measurement remains the authoritative measured total available from that source.
- The estimated pump + Radonett figure is an **attribution inside that total**, not additional site consumption.
- Never add the estimate to Tibber's total when calculating house consumption.
- Show measured total and estimated consumer attribution as separate values.
- Other known consumers (NIBE, Tapo, EV charger, etc.) may help explain concurrent changes later, but must not be subtracted unless their measurements are fresh, correctly aligned and verified.

## Quality and UI requirements

Display the consumer as **Vattenpump + Radonett**.

Show:
- estimated current power only when a current inference is supported;
- estimated energy today and over selectable periods;
- estimated run time, split by inferred operating mode when supportable;
- candidate/observed event count;
- data freshness and confidence/quality;
- a clear **Uppskattning – inte direkt elmätning** label.

Suggested quality levels:
- **Ej kalibrerad:** collect data; no numerical estimate presented as reliable.
- **Preliminär:** repeatable pattern exists but attribution remains uncertain.
- **Kalibrerad uppskattning:** enough aligned examples to estimate incremental power with documented uncertainty.
- **Otillräckligt underlag:** stale, sparse, conflicting or overlapping data.

Do not present false precision. Round estimates to a sensible level based on observed variability.

## Safety and scope

- Read-only only. No pump, Radonett or GROHE controls.
- No changes to water-system settings.
- No invented sensor readings or fixed device wattages.
- No assumption that pressure stability means Radonett is off.
- No assumption that pressure rise uniquely proves pump operation.
- Preserve missing/stale values as null/unknown.
- Keep credentials and device identifiers server-side.

## Implementation sequence

1. Inspect actual Tibber and GROHE history APIs and their SQLite query semantics.
2. Add a pure, unit-tested estimator that accepts normalized, timestamped samples and emits candidate events/estimates without side effects.
3. Add a read-only API endpoint for the estimated-load summary/history.
4. Run in observation/learning mode first; expose signal coverage and candidate events for validation.
5. Add dashboard presentation only after the backend output is locally verified.
6. Tune thresholds using the user's real data. Do not assume thresholds or calibration wattage in advance.

## Acceptance criteria

- The combined pump + Radonett consumer is represented as one logical consumer.
- The model supports pump + Radonett and Radonett-only candidate modes.
- Stable pressure does not automatically mean the Radonett is off.
- Pressure change alone does not automatically mean the pump is on.
- Samples are timestamp-aligned and stale/gapped data is handled conservatively.
- Estimated energy is integrated only across supported intervals.
- Estimates are never added to measured whole-home consumption.
- All outputs are explicitly marked as estimates and include data-quality information.
- Unit tests cover sparse GROHE samples, stable pressure with an electrical signature, pressure recovery with power increase, unrelated concurrent load changes, stale data, time skew, gaps and no-double-counting behavior.

## Backend implementation (2026-11-30)

Implemented on `feature/grohe-water-monitoring`:

- `water-system-estimator.mjs`: pure observation analyzer; no writes or provider calls.
- `test/water-system-estimator.test.mjs`: unit tests for observation-only output, pressure recovery candidates, stable-pressure power steps, sample gaps and stale data.
- `GET /api/estimated-loads/water-system?hours=720`: read-only JSON endpoint combining existing Tibber and GROHE histories.
- No dashboard files changed.
- No estimated watts or kWh are emitted yet. The endpoint reports sample coverage, freshness, pressure-recovery candidates and power steps during approximately stable pressure.
- Pressure and power thresholds are heuristic event-detection thresholds only; they are not calibrated device signatures and must not be interpreted as proof of pump/Radonett operation.
- No derived measurement persistence is added yet. The output is recomputed from source histories, preserving the existing provider data as the only stored measurements.

Local test execution has not yet been performed for these commits. Run `npm.cmd test` from the project directory before relying on the implementation.
