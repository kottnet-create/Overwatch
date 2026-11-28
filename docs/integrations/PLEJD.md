# Plejd integration

## Scope

Overwatch will initially monitor Plejd through the user's GWY-01 gateway. The integration is read-only. It must not issue mesh commands, control outputs, execute scenes, alter configuration or commission devices.

## Architecture

Provider-specific code lives in integrations/plejd/. Tests live in test/plejd/. The integration must not be mixed into GROHE or Tapo modules.

The intended flow is:

1. Authenticate server-side to the Plejd cloud using local credentials.
2. Fetch the selected installation's inventory.
3. Subscribe to the GWY-01 remote gateway WebSocket for state reports.
4. Normalize only verified state fields.
5. Persist meaningful state changes using the existing shared measurement/history storage conventions.
6. Expose status and inventory through read-only local API routes.

The integration includes a read-only Parse cloud client, local inventory monitor, a persistent GWY-01 WebSocket client, an initial mesh-state snapshot and live output-state updates. Gateway reconnects use bounded backoff and a site-derived stable client GUID.

## Data and privacy rules

- Never commit .env, account credentials, session tokens, site crypto keys or raw authenticated responses.
- Do not return secrets or raw cloud payloads from API endpoints.
- Unknown values remain null; do not infer off/zero from missing state.
- Keep provider timestamps separate from Overwatch receipt timestamps when a source timestamp exists.
- A disconnected gateway must not prevent other providers or the server from starting.
- Do not weaken the existing IoT network isolation for Plejd.

## Upstream protocol reference

The gateway/cloud approach is based on the community-maintained 8408323/ha-plejd project, which documents a reverse-engineered Plejd cloud login and GWY-01 WebSocket transport. It is not an official Plejd developer API and may stop working after provider changes.

Reference: https://github.com/8408323/ha-plejd

The upstream project declares the MIT License. Any substantial copied code must retain its copyright and license notice. This Overwatch foundation currently contains an independent mapper and error types, not copied protocol implementation.

## Local configuration and endpoints

Add the following to the private root `.env` file (never commit or share it):

```dotenv
PLEJD_USERNAME=your-plejd-account-email
PLEJD_PASSWORD=your-plejd-account-password
# Required only when the account has more than one installation:
PLEJD_SITE_ID=
```

- `GET /api/plejd/status` reports whether credentials are configured and the latest successful inventory status.
- `GET /api/plejd/devices` performs a fresh cloud login and inventory read. It does not control devices.
- If exactly one installation exists it is selected automatically. If multiple exist, set `PLEJD_SITE_ID`; no arbitrary default is chosen.
- The Parse session token and raw `getSiteById` response are kept inside the server-side request flow. Only the normalized inventory is returned.
- Inventory refresh is on demand; no background polling is enabled yet.

## Verification status

- [x] Folder and module boundary defined.
- [x] Mapper updated for actual cloud inventory structure.
- [x] Read-only cloud login and site inventory client implemented.
- [x] Local monitor and GET endpoints implemented.
- [x] Unit tests authored for mapper, cloud client and monitor.
- [ ] Run the complete Plejd test folder locally, including gateway-client tests.
- [ ] Verify inventory against the user's live Plejd account.
- [x] Implement GWY-01 WebSocket subscription, initial snapshot and live output-state decoding.
- [ ] Validate the permanent WebSocket client against the user's live gateway and confirm reconnect behavior.
- [ ] Add SQLite history and UI.
