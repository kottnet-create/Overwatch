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
