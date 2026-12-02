# Overwatch handoff — go2rtc lifecycle verified — 2026-12-02

## Repository state

- Repository: https://github.com/kottnet-create/Overwatch
- Working branch: `feature/dashboard-energy-overview`
- Branch head before this documentation update: `b83d00dd02f7f8a9b204640ac644be7acf47639a`
- No code changes are included in this handoff.
- `main` was not changed; no merge was performed.
- Existing handoff `docs/handoffs/2026-12-02.md` was preserved. This is a separate milestone note, not an overwrite.

## go2rtc implementation

The branch contains the managed go2rtc lifecycle implementation:

- `go2rtc-process.mjs` manages the child process start and shutdown.
- `server.mjs` requests go2rtc startup when the Overwatch server is listening and closes the managed process during shutdown.
- `start-windows.cmd` starts Node with `--env-file-if-exists=.env`.
- `.gitignore` excludes the local `extras/` directory.
- `README.md` documents the local setup and environment variables.
- `test/go2rtc-process.test.mjs` covers the process lifecycle.
- Configuration variables: `OVERWATCH_GO2RTC_ENABLED`, `OVERWATCH_GO2RTC_PATH`, and `OVERWATCH_GO2RTC_CONFIG`.

Local executable/config expected by the current defaults:
- `extras/go2rtc/go2rtc.exe`
- `extras/go2rtc/go2rtc.yaml`

The real local `extras/` content and private configuration remain untracked/ignored and must not be committed.

## User-confirmed local verification — 2026-12-02

The user pulled the latest branch changes and ran:

```text
tests 99
suites 0
pass 99
fail 0
```

The user then confirmed:
1. Overwatch starts with `npm.cmd start`.
2. The server reports `http://127.0.0.1:8780` and local-only binding.
3. go2rtc starts automatically (terminal reports `go2rtc start requested.`).
4. The garage camera image is displayed in Overwatch.
5. On Ctrl+C, the terminal reports `go2rtc stopped (SIGTERM).`

This confirms the go2rtc startup, working camera playback, and normal shutdown path in the user's local Windows environment. The 99/99 result is user-reported local test evidence, not a CI claim.

## Earlier test fix

The previous local test run had one failure because `path` was not imported in `test/go2rtc-process.test.mjs`. The missing import was fixed in commit:

`b83d00dd02f7f8a9b204640ac644be7acf47639a`

The user then reran the complete suite and reported 99 passing, zero failing.

## Remaining notes

- The go2rtc lifecycle is now locally verified; no further go2rtc work is required unless a new issue appears.
- Keep the server loopback-only; do not expose it to LAN/WAN as part of this work.
- Preserve the local `extras/` folders and private `go2rtc.yaml`; do not add them to Git.
- Continue on `feature/dashboard-energy-overview` unless the user explicitly chooses another branch.
- Do not change `main`, merge branches, or alter existing stash entries without explicit approval.

## Suggested next step

Return to the user's next chosen Overwatch task. Before editing, inspect the current branch head and relevant source files. Do not assume a next dashboard task without asking the user.


## VPN migration — NordLynx/Meshnet to UniFi WireGuard — 2026-12-02

### Decision and architecture boundary

- The user accepted replacing the NordVPN Meshnet/NordLynx remote-access approach with WireGuard hosted on the UniFi UCG Ultra.
- Overwatch itself remains local and independent of the VPN. Remote access is a separate, restricted network-access layer for explicitly approved devices.
- Keep Overwatch bound to `127.0.0.1` unless a separately reviewed and approved access design requires a change. Do not expose it directly to the LAN/WAN or weaken the existing local-only protections as a shortcut.
- Preserve the isolated IoT network and do not broaden access to IoT devices.

### Prior NordLynx/Meshnet work — partial, not operational

- A separate branch, `feature/meshnet-remote-access`, contains WIP changes to `server.mjs` and `test/starter.test.mjs`; a prior user-reported run on that branch passed 90/90 tests.
- The WIP included Meshnet allowlist / Host / Origin handling and a local `.env` allowlist entry for `100.86.118.194:8780`.
- A Windows Firewall inbound rule was configured for TCP 8780, remote Samsung Meshnet address `100.83.121.125`, on interface `NordLynx` (profile Any).
- No portproxy was created.
- The Overwatch server still bound to `127.0.0.1`; therefore this work did not establish working Meshnet access to Overwatch and was expected to be superseded by the UniFi approach.
- The Meshnet WIP stash is recorded as `stash@{1}` on `feature/meshnet-remote-access`. Do not apply, pop, or delete it without inspecting it and obtaining the user's approval.

### UniFi WireGuard — planned/partially inspected, not yet verified active

Recorded configuration observations and plan:
- Gateway: UniFi UCG Ultra.
- DDNS hostname: `overwatch-hem.duckdns.org`; it was checked and resolved to `217.208.171.237` at the time of the prior session.
- WAN1 had a public IPv4 address via DHCP (`217.208.171.237` at the time checked).
- Upstream CPE/NAT behavior and inbound UDP reachability were not verified.
- Planned WireGuard listen port: UDP `51820`.
- Planned VPN network: `192.168.2.0/24`, gateway `192.168.2.1`.
- Intended first client: `Overwatch-PC`, planned VPN address `192.168.2.2`.

Important status distinction:
- WireGuard server creation/activation and configuration download were **not confirmed**.
- A first client profile was displayed in the UI, but generation/export/import was **not confirmed**.
- No UniFi firewall-rule or port-forward changes were made in the recorded session.
- No successful remote VPN connection or Overwatch access over WireGuard was confirmed.
- The intended access policy was narrowly scoped: approved VPN clients to the Overwatch host `192.168.1.218`, TCP port `8780` only; keep IoT isolation. Add the Samsung S23 as a separate approved client after the PC path is verified.

### Next steps when VPN work resumes

1. Inspect the UCG Ultra and confirm whether the WireGuard server exists and is active; do not recreate it blindly.
2. Confirm whether the `Overwatch-PC` client profile has actually been generated, exported and imported.
3. Verify the upstream CPE/NAT path and UDP 51820 reachability before making any port-forward/firewall change.
4. Design and test how a VPN client can reach the local-only Overwatch service without casually changing its loopback binding. The current `127.0.0.1` binding means the planned VPN-to-`192.168.1.218:8780` rule alone does not establish a working path.
5. Only after the access path is understood, apply narrowly scoped UniFi rules with explicit user approval; do not grant VPN clients broad access to the LAN or IoT network.
6. Verify PC access first, then add the Samsung S23 separately.

No VPN or firewall changes should be made without the user's explicit approval. Do not change `main`, merge branches, or alter the Meshnet stash as part of this documentation update.
