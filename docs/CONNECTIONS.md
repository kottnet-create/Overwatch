# Add your own connection

The starter has a deliberate boundary:

**Equipment → your private read-only adapter → schema-1 JSON → recorder/dashboard.**

The dashboard doesn’t need passwords, device control access, or knowledge of how each device communicates.

## Homey

Homey was a key component of the original build. It already connected many of the devices and exposed their readings. Some measurements in that project came from direct local connections instead. Don’t assume all equipment must route through Homey.

The included `examples/homey-export.homeyscript.js` is a small, read-only **manual export example**:

1. Use [HomeyScript](https://homey.app/a/com.athom.homeyscript) on your own Homey.
2. Open the example in a text editor and copy it into a new HomeyScript.
3. Fill the `selection` list with your own device IDs, metric keys and capability IDs. Inspect the available capabilities in [Homey Developer Tools](https://tools.developer.homey.app/).
4. Select the correct equipment and verify the units. Do not copy example names into a live system without checking their meaning.
5. Run the script, then copy its returned JSON to a local file and import that file into the dashboard.
6. Treat unavailable/stale results as unknown. An unchanged capability timestamp may mean an old reading or a device that does not publish often; verify your particular device’s reporting behaviour.

This example reads `Homey.devices.getDevices()` and capability values. It does not change capabilities, trigger Flows, authenticate a standalone app, or schedule itself. It is not an end-to-end automatic Homey integration. Test it on your own Homey; no live-device validation is included in this starter release.

For a continuous Homey adapter, follow the official [Homey Web API documentation](https://api.developer.homey.app/) and the authentication method available for your setup. A third-party Web API application needs its own registration/authentication; Peter’s saved login is not included or reusable. Keep any tokens on the server side, and request the narrowest access you need.

## Direct local equipment

Heat pumps, inverters and meters may expose local APIs or protocols such as Modbus. “It has Wi-Fi” does not establish that an accessible reading exists. Check the exact device model, documented protocol, register definitions, unit scaling and permissions first.

No device-specific polling or register map is shipped here. A connection supported on Peter’s equipment is not automatically supported on yours. Start with one read-only measurement, compare it against a trustworthy display, then have your adapter write schema-1 JSON.

Your adapter should:

- Read only what you need, with appropriate timeouts and polling intervals.
- Convert units to the documented format.
- Preserve measurement times and reject stale/unavailable values.
- Align independent source timestamps before calculating a building split.
- Write its output atomically (temporary file then rename).
- Keep device addresses, IDs, tokens and credentials outside `public/`.

## GROHE Sense / Sense Guard

GROHE is connected directly by the private server-side adapter. The integration is read-only:

- `grohe.mjs` handles authentication and GET-only device requests. Tokens are stored locally in `data/grohe-auth.json`; never commit or share this file, `.env`, tokens or cookies.
- `grohe-monitor.mjs` discovers locations, rooms and appliances from the account. It recognizes appliance type 103 as Sense Guard and type 101 as Sense, but does not hard-code account-specific device IDs.
- The server refreshes GROHE data at startup and every five minutes. The latest measurements are stored in the shared `data/overwatch.sqlite` database with the provider timestamp and Overwatch receipt timestamp. Retention is 30 days.
- Repeated polling of an unchanged provider timestamp is not written as a new measurement. This is important for Sense, which may report less frequently than the Guard.
- Device identifiers are hashed before they are stored or returned by the monitoring API. Serial numbers, installer details, addresses and command objects are not exposed.
- The current measurement mapping is Guard flow rate (L/min), pressure (bar), system temperature (°C), latest withdrawal (L and L/min), and Sense temperature (°C), humidity (%) and battery (%). GROHE's API does not provide unit labels with these numeric fields; the mapping follows the device field definitions and must be checked against the GROHE app when validating readings.
- The local read-only endpoints are `/api/grohe/status`, `/api/grohe/devices` and `/api/grohe/history?hours=24` (maximum 720 hours). GROHE is also included in the provider summary at `/api/status`.
- Provider connectivity and device-data freshness are assessed independently. Guard readings use a 30-minute freshness threshold; Sense readings use 48 hours because the battery-powered sensor can report less frequently. These are monitoring thresholds, not a claim that every device always reports on that schedule.

No valve, command, configuration or firmware operations are exposed. Do not add POST, PUT, PATCH or DELETE requests to GROHE. A device can remain registered while its measurement timestamp is stale; show data freshness separately from account registration and API connectivity.

## Recorder operation

Start `collector.mjs` with the input file your adapter produces. It checks the file every 30 seconds, validates it, and adds only samples newer than the last saved sample. It preserves original measurement times and refuses a source-label change to prevent accidental mixing. Archive the old history before switching sources. It does not backfill older out-of-order samples into an existing history.

A fresh sample can still contain stale values if an adapter supplied them incorrectly. The starter cannot verify hardware measurements; that responsibility stays with the adapter.

## Local display versus remote display

`server.mjs` binds only to `127.0.0.1` and allows only local Host headers. It is intended for the same computer running the dashboard. It deliberately does not expose unauthenticated home readings to your LAN or the internet. A phone, TV or another computer cannot use that loopback address to reach the recorder.

Deploying on a NAS or allowing other screens to read it requires a separately designed, authenticated network service. Keep the collector private and expose only the minimum read-only data. The video’s installed TV app and restricted access arrangement are outside this starter’s scope.


## GROHE water overview and summary

- The read-only GROHE summary endpoint is `GET /api/grohe/summary`.
- Daily water consumption is read from the active, connected Sense Guard's aggregated withdrawal data (`data.withdrawals[].date` and `waterconsumption`), using the Europe/Stockholm calendar day.
- The summary exposes today's total, the latest locally stored Guard/Sense readings, and up to seven daily totals for the overview chart.
- GROHE history queries use the provider measurement timestamp (`source_at`) for their requested time window and include only currently connected, available devices. Disconnected duplicate registrations remain visible in the device inventory but are excluded from current history and summary.
- The shared measurement store keeps receipt-time filtering as the default for other providers; GROHE opts into source-time filtering explicitly.
- All endpoints remain read-only. No valve commands or GROHE write routes are exposed.


## Tapo P115 energy monitoring

The two configured Tapo P115 plugs are polled directly over the local network by the private server-side adapter. The integration is read-only and does not expose any relay, on/off, reset, or configuration operations.

Configured devices:

- `192.168.20.120` — Avfuktare i grunden
- `192.168.20.31` — Dator

The two remaining P115 plugs are not configured. Device IPs and labels are currently defined in `tapo-monitor.mjs`.

Configure the Tapo account email and password as `TAPO_USERNAME` and `TAPO_PASSWORD` in the private root `.env` file. Never put credentials in browser files, Git, screenshots, or chat. Restart Overwatch after changing the environment.

The Tapo app's Third-Party Compatibility setting must be enabled for local third-party access on firmware that requires it. The adapter uses the unofficial `tp-link-tapo-connect` Node.js library and attempts local KLAP authentication with legacy fallback. Some newer firmware may use TPAP or otherwise change local authentication; a connection failure must be diagnosed from the actual device/firmware response rather than bypassed.

Polling runs at startup and once per minute. The adapter stores these values in the shared `data/overwatch.sqlite` database:

- Current power: `current_power` from the device, converted from mW to W.
- Today's energy: `today_energy`, converted from Wh to kWh.
- Current month's energy: `month_energy`, converted from Wh to kWh.

The P115 energy response does not provide a reliable timezone-qualified measurement timestamp in the normalized fields used here. Therefore `source_at` and `received_at` both represent the local Overwatch poll time; they must not be interpreted as the plug's original sensor timestamp. The 30-day retention policy is shared with the other providers.

Local read-only endpoints:

- `/api/tapo/status`
- `/api/tapo/devices` (performs a fresh read of both configured plugs)
- `/api/tapo/summary`
- `/api/tapo/history?hours=24` (maximum 720 hours)

The Tapo page shows current power, today's energy, monthly energy, connection status, and recent stored measurements. The device's reported on/off state is displayed for context only; Overwatch cannot change it.
