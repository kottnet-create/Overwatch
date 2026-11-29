# Overwatch – technical plan

This document records the implementation plan for the personal home-energy dashboard.

## Goal

Build a local-first dashboard that combines the user's own energy systems, preserves timestamped history, and calculates energy flows and financial results without double-counting.

## Confirmed data sources

| Source | Intended responsibility | Integration status |
| --- | --- | --- |
| Huawei FusionSolar | PV generation | Investigate Northbound API access and account/installer permissions |
| Emaldo | Home battery charge, discharge and state of charge | Product confirmed: Power Store, 3 battery modules, 15.36 kWh total storage capacity. Owner describes system as 15 kW; official product information lists up to 10.8 kW charge/discharge. Customer API/access method still unconfirmed |
| Tibber + Tibber Pulse | Grid import/export, live power, consumption history and electricity prices | Official Tibber APIs available; confirm scopes and available fields for this account |
| Zaptec | EV charger state, charging sessions and energy | Charger confirmed: Zaptec Go. Official Zaptec Cloud REST API verified. Current developer guide says API access requires an owner/service UserGroup and access requested through Zaptec country representative or Support; current documented token flow is OAuth 2.0 password grant, planned to transition to authorization-code grant. Portal visibility alone does not confirm API access. Read-only integration must use GET endpoints only |
| myUplink / NIBE F1255 | Heat-pump measurements and, if exposed, software/version information | Official public myUplink v2 API and OAuth endpoints verified. GET endpoints expose systems, devices, parameter points, alarms and firmware info; API also has write endpoints, so Overwatch must request READSYSTEM only and implement GET-only calls. Exact F1255 points and account access remain to be verified |

## Architecture principles

1. **Read-only integrations.** Overwatch will not send commands or change settings on the inverter, battery, charger or heat pump.
2. **Server-side credentials only.** OAuth tokens, passwords, API keys and device identifiers must never be placed in `public/` or browser JavaScript.
3. **One adapter per provider.** Each adapter authenticates, fetches source data, normalizes units and timestamps, and reports source freshness.
4. **Canonical measurements.** Store original source, source timestamp, received timestamp, metric, value and unit. Preserve raw provider payloads only where useful and safe.
5. **No fabricated values.** Missing, stale or unavailable readings remain unknown/null, never silently converted to zero.
6. **No double counting.** Tibber Pulse is a candidate source for grid-meter measurements, but its GraphQL fields must not be assumed to represent one signed net-flow value: the official schema distinguishes instantaneous consumption (`power`) from net power production (`powerProduction`) and warns that meter fields may be incomplete. Verify the user's meter semantics before normalizing grid import/export. PV inverter generation, battery flow and Zaptec charging are separate components used for attribution and reconciliation, not blindly added to a meter total.
7. **Separate energy and money.** kWh flows and SEK cost/revenue calculations are separate layers with explicit assumptions and tariff components.
8. **Keep history.** Store timestamped samples in persistent storage on the eventual always-on host/NAS. Backups and retention must be planned before production use.
9. **Build in stages.** First establish the canonical data model and demo UI, then integrate one source at a time and validate readings against the manufacturer's app.

## Initial energy model

The dashboard should distinguish at least:

- PV generation (kW / kWh)
- Grid import and grid export (kW / kWh)
- Battery charge and discharge power (kW), plus state of charge (%)
- Whole-home load (kW / kWh), where measurement semantics are verified
- EV charging power and session energy (kW / kWh)
- Heat-pump measurements exposed by the specific NIBE model
- Electricity spot price and applicable network/tax/supplier charges (SEK/kWh)
- Export compensation and other export-related credits (SEK/kWh)

A single instantaneous power reading is not enough to calculate energy: integrate valid, timestamped power samples over time or use authoritative energy counters. Every derived figure must identify its source and assumptions.

## NIBE monitoring and software information

The NIBE F1255 integration in Overwatch is **read-only**, regardless of which controls the myUplink mobile app may offer on the free account.

Planned information, subject to what myUplink actually exposes for this device/account:

- Current indoor/outdoor and relevant flow/return temperatures
- Hot-water temperatures and status
- Compressor frequency and operating information
- Brine in/out temperatures and other available heat-pump measurements
- Current software/firmware version and update availability, if exposed by the official API

Overwatch may display update/version information, but will not initiate firmware installation or change heat-pump settings. Users can continue to use the official myUplink app for any controls available under their subscription. Do not assume every possible F1255 reading or firmware action is available through the API.

## Initial financial model

Report separately:
- Imported electricity cost
- Variable grid charges and energy tax
- Fixed fees (shown separately, not allocated invisibly)
- Export revenue / credits
- Estimated value of self-consumed PV
- EV charging cost
- Battery charge/discharge and any measured/verified savings
- Net operating cost

Avoid claiming battery or solar "profit" without a stated counterfactual and verified tariff/efficiency assumptions. Present estimates separately from invoice-verified totals.

## First implementation milestones

### Milestone 1 – Foundation
- Rename visible product identity to Overwatch.
- Replace starter-specific labels and demo copy.
- Introduce provider-neutral measurement and source-status concepts.
- Keep synthetic demo data clearly marked as synthetic.
- Add tests for unit conversion, freshness, timestamp alignment and energy-balance calculations.

### Milestone 2 – Provider discovery
- Confirm exact models and account permissions.
- Confirm official API availability, rate limits, OAuth requirements and terms for each provider.
- Start with a read-only Tibber Pulse or myUplink proof of concept.
- Confirm the Emaldo integration route with Emaldo; do not depend on undocumented/private endpoints.

### Milestone 3 – Persistence and dashboard
- Add a private server-side adapter/collector.
- Persist data on a durable volume.
- Add energy-flow, history and cost views only after data is validated.

## Provider documentation to verify during implementation

- Tibber developer portal: https://developer.tibber.com/docs/
- Tibber Data API: https://data-api.tibber.com/docs/
- Zaptec developer guide: https://docs.zaptec.com/
- myUplink API: https://api.myuplink.com/swagger/index.html
- Huawei FusionSolar SmartPVMS manual / Northbound API account: https://info.support.huawei.com/Energy/info/en_US/solar/docView/EDOC1100612098

## Open questions

- Whether the FusionSolar company administrator/installer can create a Northbound API account and enable the required read-only plant/device data capabilities.
- Whether Emaldo provides a supported customer/partner API or export for the Power Store.
- Ask Zaptec whether they can provision a dedicated API UserGroup/service account for the private read-only Overwatch integration; separate portal user “Overwatch Zaptec” is active and has User + Owner roles on Immesstad 607.
- F1255 returns 499 public API points. Dashboard maps live values by their BT labels/names: outdoor temperature, BT2 supply, BT3 return, BT6 hot-water charge, BT7 hot-water top, BT10/BT11 brine in/out and BT12 condenser. User verified the displayed temperatures against myUplink. Local SQLite history is implemented: read-only collection at server start and every five minutes, 30-day retention, provider source timestamp plus polling timestamp, configurable database path via OVERWATCH_DB_PATH, and local history endpoints. Heat-pump history charts read the stored BT7 series. Live compressor frequency is parameter ID `41778` (`Aktuell kompressor­frek­vens`, Hz); the user confirmed the Overwatch card value (40.0 Hz) matches the official NIBE app on 2026-11-26, and local history chart collection is working. Parameter `43122` is minimum compressor frequency, not the live value. Alarms and firmware info remain future GET-only tasks.
- Whether the Tibber Pulse is connected to the main electricity meter and which grid data fields are available.
- Electricity supplier, grid operator, tariff, fuse size and export compensation terms.
- NAS model and supported Node/Docker runtime.


## Camera monitoring

The camera UI is configuration-driven. The home overview contains compact camera panels and the Cameras page contains larger panels.

| Camera | Role | Status |
| --- | --- | --- |
| Tapo C520WS | Garage | **Verified working in Overwatch from the main LAN across the IoT VLAN boundary (2026-11-29):** live video, audio and PTZ movement. Camera IP `192.168.20.137`; Overwatch PC `192.168.1.218`. go2rtc reads RTSP `/stream1` over TCP (`#transport=tcp`) and serves WebRTC locally. UniFi uses one narrow Allow rule from the PC IP to the camera IP with one combined destination port list `Overwatch Tapo` containing TCP 554 (RTSP) and TCP 2020 (ONVIF/PTZ). Both ports were verified with `Test-NetConnection`; user confirmed live media and camera movement in Overwatch. Keep the real go2rtc config/credentials outside Git. ONVIF zoom and preset save/recall from Overwatch have not been verified in this session. |
| Tapo C460 | Outdoor | Battery/solar camera on direct Wi-Fi. No standard RTSP/ONVIF; investigate TP-Link proprietary Direct stream via pytapo/Tapo: Cameras Control. User reports no Camera Account or Third-Party Compatibility option in app. Live stream should be on-demand and released when viewer closes. Motion-event push is unverified and may be unavailable because battery models often do not expose ONVIF events. |

The `/api/cameras` endpoint exposes metadata only. Stream URLs and credentials must remain server-side in local environment configuration and must never be returned to browser code. Add future cameras to `cameras.mjs`. Browser live video is now confirmed working for the garage camera. PTZ pan/tilt and preset save/recall have been verified externally in Agent DVR on the IoT network. Overwatch server-side ONVIF adapter and UI controls are committed; installation/configuration and runtime verification are still pending. Zoom is not a priority.


### C520WS browser playback bridge

The selected bridge is go2rtc. It consumes the existing RTSP source and exposes a WebRTC browser player locally. Overwatch displays the player only when `OVERWATCH_GO2RTC_ENABLED=true`; the public camera API never returns the RTSP source or credentials. Sample configuration: `go2rtc.example.yaml`. Keep the real config and environment credentials local and untracked.

The private Windows config is at `C:\\Overwatch-extra\\go2rtc\\go2rtc.yaml` (never commit it; it contains the RTSP account). The verified stream is named `overwatch_garage`, uses the camera's `/stream1` RTSP path and forces RTSP-over-TCP with `#transport=tcp`. The local go2rtc API listens on `127.0.0.1:1984`; WebRTC listens on `:8555`. The user confirmed live moving video and audio in Overwatch.

Cross-VLAN access is verified with one narrow UniFi Allow rule: source `192.168.1.218`, destination `192.168.20.137`, IPv4/TCP, Always, Connection State All, Auto Allow Return Traffic enabled. Its single destination port list is named `Overwatch Tapo` and contains TCP 554 (RTSP) plus TCP 2020 (ONVIF/PTZ). Both ports returned `TcpTestSucceeded=True`. Keep this as one combined list: the user found that selecting either of two separate port lists in the rule replaced the other selection, so selecting ONVIF alone removed RTSP access and interrupted the video. The combined list restored both video/audio and PTZ movement.

go2rtc WebRTC also requires the browser to reach the local PC service (default HTTP TCP 1984 and media TCP/UDP 8555); these are local-host ports, not additional camera VLAN openings. Do not broaden the IoT rule or expose camera ports to WAN. Ping/ICMP to the camera timed out during testing, but TCP 554/2020 worked; do not treat ping failure alone as a connectivity fault. PTZ movement from Overwatch is now verified. ONVIF zoom and preset save/recall from Overwatch were not verified in this session.

## Future always-on host and TV dashboard

The current Windows PC is the development and interim runtime environment; it is normally powered off and should not be treated as the permanent always-on host. After the currently planned Overwatch features are implemented and validated, evaluate moving the service to a dedicated low-power always-on host.

- Initial target to evaluate: Raspberry Pi 4 or Raspberry Pi 5. Choose the final model/RAM and storage only after checking the actual workload, especially simultaneous camera streaming, data collection and database writes.
- The user's available Raspberry Pi 1 Model B+ (512 MB, ARMv6) is not a suitable host for the current Node.js 22.5+ application and should not be used for production.
- Keep the application portable: configuration and credentials outside the repository, persistent application data separated from code, documented startup/service setup, and a tested backup/restore procedure.
- Keep the active SQLite database on reliable local storage on the host. Use the ReadyNAS as temporary network file storage and backup target, not as the live SQLite database location.
- The ReadyNAS NV+ v2 is an interim device only. Restrict its network access, expose no NAS services directly to the internet, and give Overwatch a dedicated non-admin SMB account with access only to required shares. Treat its ageing disks as untrusted until extended SMART tests and RAID health checks complete; maintain a separate backup.
- Reassess the best always-on platform before purchase. A newer Raspberry Pi, small x86 mini-PC, or another suitable platform may be preferable depending on the final camera and integration workload. No hardware purchase is committed yet.
- Future display goal: use a Fire TV Stick or other thin client to open a TV-optimized Overwatch dashboard from the always-on host. This is deferred until the existing core features are complete. The TV client should only display the dashboard; server-side integrations and credentials remain on the host.
- Remote access should be provided through the UniFi VPN (for example WireGuard/Teleport) with narrowly scoped network access, not by exposing the NAS or the local Overwatch server directly to the public internet.



### Tapo C460 battery-camera integration (research and next steps)

The C460 is connected directly to Wi-Fi (no H200 hub). TP-Link's documentation says battery/solar models including C460 generally do not support RTSP/ONVIF because of their power-saving design. Do not try to reuse the C520WS RTSP/go2rtc or ONVIF path.

A community project, HomeAssistant-Tapo-Control, explicitly lists C460 as supported and provides proprietary TP-Link Direct streams for battery/solar cameras. Direct streams do not pass through go2rtc. The underlying Python library pytapo documents direct streaming and native WebRTC sessions, with FFmpeg required for media decoding. Candidate approach: a small isolated local Python sidecar using a pinned, reviewed pytapo version; Overwatch Node server controls it over loopback only and proxies the resulting media to the browser. Keep C520WS/go2rtc untouched.

Authentication must be verified for this exact C460 firmware. User reports firmware 1.2.2 (EU hardware/region/build not yet confirmed). Community documentation indicates newer Tapo firmware may require the TP-Link cloud account credentials (not a Camera Account); never request credentials in chat and never commit them. Store secrets only in the private local .env or a protected local secret file. User confirmed TP-Link account two-step verification (2FA) is already enabled; compatibility of an interactive 2FA challenge with pytapo remains unverified. Important firmware-specific finding: a report for C460 hw 1.0 / fw 1.2.2 Build 260416 describes a 10-request login-phase counter and a 1800-second temporary lockout; even discovery/probe requests can consume attempts. The report says pytapo's redundant probes were reduced in a subsequent change, tested successfully on that camera, and current pytapo main contains logic to skip a redundant legacy-login probe when discovery already identifies the login mode. Before any live attempt, inspect/pin a pytapo release/commit containing that fix and verify its exact request sequence. Do not run trial logins, repeated discovery calls, or Home Assistant config flows against the user's camera. Make at most one carefully planned authentication attempt only after confirming the required credentials/2FA behavior and current library fix.

Expected behavior:
- No continuous polling or stream when nobody is viewing the camera.
- Start a direct stream only on explicit user request/opening the C460 view.
- Stop the stream and release the session when the view closes or after a short idle timeout.
- Do not wake the battery camera repeatedly for background thumbnails.
- Motion-triggered UI updates are a separate research item: community docs say motion entities generally require ONVIF events, which battery/solar models may not expose. Do not promise push alerts until verified. Potential fallback: show the last event/recording only if a safe, supported local API is established.

Network research indicates the community integration uses local camera TCP 443 for control and TCP 8800 for proprietary direct video; 2020 is only relevant if ONVIF events exist. User reports the C460 currently has DHCP address 192.168.20.167. From the Windows Overwatch PC on the same IoT SSID/VLAN (PC 192.168.20.218), TCP 443 and TCP 8800 both returned TcpTestSucceeded=True while the C460 live view was active in the Tapo app; both failed while the battery camera was asleep. This supports on-demand wake behavior and confirms no new UniFi firewall rule is needed for these ports in the current same-VLAN test. Do not open WAN ports. Before adding any UniFi rules, verify that this DHCP address is still assigned to the C460 and test reachability from the Overwatch host. Add only narrow host-to-camera rules after confirming the exact protocol.

No C460 code, credentials, or firewall rules have been added yet. First validate authentication and a single on-demand snapshot/direct stream on the user's Windows development PC, then integrate into Overwatch and test stream shutdown.


### Latest C460 authentication test (2026-11-25)

The user confirmed that C460 uses the normal TP-Link/Tapo cloud account; the Tapo app did not offer a separate Camera Account for this camera. Two-step verification is enabled on that account: authenticator/app code is the primary method and email is the backup.

A local Python test was run from `C:\\Overwatch-extra\\Tapo-C460\\venv\\Scripts\\python.exe`, using `getpass()` to avoid echoing the password. The user confirmed that no characters were visible while typing, which is expected. The library returned `Exception: Invalid authentication data`.

This failure does not prove that the password is incorrect and does not isolate whether 2FA, firmware, login flow or library behavior caused the rejection. Before another attempt, inspect the exact installed pytapo/pyTapo version and source/request sequence and verify the relevant firmware-specific fix. Do not perform repeated discovery/login probes; the earlier notes about a limited login-phase request counter and temporary lockout remain important. The suggestion to try username `admin` with the cloud password is unverified and must not be treated as an established fix. Never request or store the user's password or 2FA code in chat or Git.
