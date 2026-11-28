# Plejd integration (Overwatch)

This directory owns the Plejd provider adapter. Keep Plejd code, tests and diagnostics separate from GROHE and Tapo.

## Current stage

- Foundation mapper and typed integration errors.
- Read-only data contract.
- No login, network connection, WebSocket subscription, polling or device control is enabled yet.

## Planned stages

1. Read-only Plejd cloud login and site inventory.
2. GWY-01 cloud WebSocket status subscription.
3. Normalized live state and connection health.
4. SQLite history for validated state changes.
5. Connections status and a dedicated dashboard view.

## Security

- Credentials must stay in the local .env; never log them or commit them.
- Session tokens, site crypto keys and raw cloud payloads must not be exposed by API responses.
- No BLE commissioning, writes, scene execution, switching or dimming.
- The upstream protocol is unofficial and reverse-engineered; cloud behavior may change.
