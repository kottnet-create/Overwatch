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

The first foundation commit only adds the data mapper and error types. Network access is deliberately not implemented until the authentication and gateway message flow have been reviewed.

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

## Verification status

- [x] Folder and module boundary defined.
- [x] Pure mapper tests authored.
- [ ] Run tests locally on the user's Windows checkout.
- [ ] Implement cloud authentication.
- [ ] Implement GWY-01 WebSocket subscription.
- [ ] Verify inventory and live state against the Plejd app.
- [ ] Add SQLite history and UI.
