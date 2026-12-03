# Mobile remote-view handoff — 2026-12-03

Branch: `feature/dashboard-energy-overview`

## Scope completed

The remote mobile view was extended to a two-tab layout:

1. **Översikt** — house-scene image with four verified callouts:
   - Tibber power
   - NIBE room temperature BT50
   - Water used today
   - Current Nord Pool price for SE3

   The page explicitly notes that solar generation, battery level and charger status are not displayed because the remote API does not currently supply verified values for them.

2. **Fjärrvy** — detailed remote page for energy, prices, water, NIBE, GROHE, Tapo, provider connections and a sanitized event log.

The remote page uses the same read-only `GET /api/remote/overview` payload. Tab switching does not make another API request. No provider refresh or device write operation is intended.

## Backend and proxy boundaries

- Main Overwatch server remains on `127.0.0.1:8780`.
- Separate WireGuard proxy remains at `192.168.1.218:8781`.
- Proxy source allowlist remains restricted to WireGuard client `192.168.2.2`.
- The proxy allows only the dedicated remote page, overview API and exact house-scene image path.
- Legacy API routes, camera/PTZ routes and WebSocket upgrades remain blocked.
- Event log is limited to ten latest sanitized entries and omits internal details, scope and IDs.
- Remote view must remain read-only and must not trigger provider refreshes.

## Files involved in the local working tree

- Modified: `server.mjs`
- Untracked: `wireguard-proxy.mjs`
- Untracked: `public/remote.html`
- Untracked: `public/remote.js`
- Untracked: `public/remote.css`
- Untracked: `test/remote-view.test.mjs`
- Untracked: `test/wireguard-proxy.test.mjs`
- Other existing untracked documentation/archive files were present; preserve them and do not delete or overwrite them.

No local code commit was made. Do not reset, clean, stash or otherwise discard the user's local working tree. Do not change `main`.

## Verification reported by the user — 2026-12-03

- `node --check .\\public\\remote.js`: passed.
- `node --check .\\server.mjs`: passed.
- `node --check .\\wireguard-proxy.mjs`: passed.
- `node --test .\\test\\remote-view.test.mjs .\\test\\wireguard-proxy.test.mjs`: 6 passed, 0 failed.
- `git diff --check`: passed. Git printed an LF-to-CRLF working-copy warning for `server.mjs`; this was not a diff-check failure.
- Files `public/remote.html`, `public/remote.js`, and `public/remote.css` exist locally.

## Issues found during browser testing

### House-scene image does not appear in Översikt

The user reported that the house image does not load in the Översikt tab.

A local PowerShell request to:

`http://127.0.0.1:8780/assets/overwatch-house-scene.webp`

returned:
- HTTP 200
- Content-Type `image/webp`
- 274080 bytes

The local file also exists at `public/assets/overwatch-house-scene.webp` with length 274080 bytes.

Conclusion: the file and main server's local static route work. The browser issue is not yet resolved. Next inspect the actual image URL in `public/remote.html`, CSS visibility/layout, and delivery through the WireGuard proxy at `http://192.168.1.218:8781/assets/overwatch-house-scene.webp`. Do not broaden the proxy asset allowlist; retain the exact-path restriction.

### NIBE values missing except compressor

The user reported that the remote NIBE section shows no available values except current compressor frequency.

A direct local request to `GET /api/remote/overview` showed that `response.nibe` contains a long sequence of historical rows, but every returned row has `parameterId: "41778"`. No BT50, BT1, BT6, BT10 or BT11 rows were present in that response.

The compressor rows contain timestamps and values, including recent values around 44 Hz. The PowerShell console rendered some Swedish characters as mojibake in the JSON output; this alone does not establish that the stored/API text is incorrectly encoded.

Important correction to the intended UI design: although the current UI is designed to display six selected NIBE points, the live API response observed during this test did not contain the five temperature points. Do not fabricate values or assume a frontend-only issue.

Next inspect:
- NIBE measurement query and selection logic in `server.mjs`
- actual SQLite schema and stored parameter IDs/labels
- mapping from NIBE records to `parameterId`, value, unit and source timestamp
- whether the remote endpoint is reading a historical table/query that currently contains only 41778

The intended six values remain:
1. BT50 Rum
2. BT1 Utomhus
3. BT6 Varmvatten
4. Compressor 41778
5. BT10 Köldbärare in
6. BT11 Köldbärare ut

Keep these in three groups: Rum och utomhus; Varmvatten och kompressor; Köldbärare in/ut. Show one latest value per parameter, while retaining historical samples in the database.

## Exact next step

When the user resumes, ask them to run the read-only PowerShell inspection command already provided in the chat. It inspects NIBE selection/mapping in `server.mjs`, `renderNibe` in `public/remote.js`, the house image reference in `public/remote.html`, related CSS selectors, and local SQLite file locations.

Then inspect the relevant code and database schema before making a narrowly scoped fix. Test both issues separately. Do not change firewall, proxy, startup, VPN, provider refresh or device-control behavior without explicit approval.
