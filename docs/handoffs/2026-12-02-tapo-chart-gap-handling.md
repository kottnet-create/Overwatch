# Tapo history chart gap handling — 2026-12-02

## Goal

Make missing Tapo power measurements visible as gaps in the 24-hour power chart. The chart must not draw a continuous line across periods where no measurements were recorded, and it must not invent or interpolate readings.

## Implementation

Branch: `feature/dashboard-energy-overview`

Commit implementing the chart change: `f717ddf1af534627e0605e0a3d292a8a1818f431`

File changed:
- `public/app.js` — `renderTapoHistoryChart(host, samples, deviceId, mode)`

Behavior added for the Tapo power chart:
- Split the line into separate segments when the interval between samples exceeds 3 minutes. Tapo power polling is approximately once per minute.
- Render isolated samples as orange circles so a single reading is not hidden merely because it has no adjacent point.
- Preserve the existing empty-state message when there are no usable samples.
- Do not create, estimate, interpolate or backfill measurements.
- Leave the daily-energy chart unchanged.

## Local verification — 2026-12-02

The user pulled the implementation onto the Windows checkout using:

```powershell
git pull --ff-only origin feature/dashboard-energy-overview
```

Checks reported by the user:
- `node --check .\public\app.js` — completed with no syntax error.
- `npm.cmd test` — 99 tests, 99 passed, 0 failed, 0 cancelled.
- The user opened the Tapo view in Overwatch and supplied a screenshot. Both Tapo P115 cards and both device history panels render:
  - `Avfuktare i grunden`
  - `Dator`
- The power charts and daily-energy bar charts are visible in the screenshot.

## Verification limitation / next check

The screenshot confirms that the charts render, but it does not contain a clear natural measurement gap. The user explained that the Overwatch server runs on the same computer being monitored:
- The dehumidifier's smart plug remains powered on.
- When the computer is shut down, the Overwatch server also stops, so collection stops for both Tapo devices.
- After the server is started again, collection resumes.

Therefore, the actual visual break across a greater-than-three-minute gap has **not yet been directly observed in the live UI**. The implementation is syntax-checked, the full test suite passes, and normal chart rendering is visually checked; gap rendering remains pending a suitable real gap or controlled test data.

At the next suitable server stop/start cycle, inspect both Tapo power charts and confirm that no line bridges the missing interval. Do not treat the absence of a gap in the current screenshot as a failure: there was no suitable gap to inspect.

## Safety and scope

- No device control behavior was added.
- No measurement values were generated or modified.
- No SQLite data, legacy JSON history, credentials, or local configuration were changed by this frontend patch.
- No VPN, firewall, camera, or server-binding settings were changed.
- `main` was not changed; work remains on the feature branch.
