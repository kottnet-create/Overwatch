# Plejd integration (Overwatch)

This directory owns the Plejd provider adapter. Keep Plejd code, tests and diagnostics separate from GROHE and Tapo.

## Current stage

- Read-only Plejd Cloud login and site inventory.
- Read-only local endpoints: `/api/plejd/status` and `/api/plejd/devices`.
- Inventory is refreshed on demand by `GET /api/plejd/devices`; no background polling is enabled.
- Read-only GWY-01 WebSocket connection with an initial mesh snapshot and live output-state updates.
- Automatic reconnect with bounded backoff and an application-level ping/pong check.
- No SQLite history or device control is enabled.

## Local configuration

Add these values to the private root `.env` file:

```dotenv
PLEJD_USERNAME=your-plejd-account-email
PLEJD_PASSWORD=your-plejd-account-password
# Only needed if your Plejd account contains more than one installation:
PLEJD_SITE_ID=
```

Never send credentials or the contents of `.env` in chat, screenshots or GitHub.

## Read-only flow

1. The server authenticates against Plejd's Parse cloud API.
2. It lists installations and uses the only installation when exactly one exists.
3. If multiple installations exist, set `PLEJD_SITE_ID`; the adapter will not choose one arbitrarily.
4. It fetches the selected site's inventory and maps room/device/gateway metadata.
5. The gateway client uses a stable site-derived client GUID and refreshes the Parse session token when reconnecting.
6. The session token and raw site response remain server-side and are not returned by the API.

## Security

- Credentials must stay in the local .env; never log them or commit them.
- Session tokens, site crypto keys and raw cloud payloads must not be exposed by API responses.
- Gateway traffic is limited to subscriptions, state snapshot requests and keep-alive messages.
- No BLE commissioning, writes, scene execution, switching or dimming.
- The upstream protocol is unofficial and reverse-engineered; cloud behavior may change.
