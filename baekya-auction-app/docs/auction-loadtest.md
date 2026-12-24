# Staging-only auction load test

This script measures the current auction screen's read amplification and Realtime connection behavior. It is intentionally read-only with respect to Postgres tables.

## Safety requirements

- Run only against a disposable staging Supabase project or local Supabase.
- The script hard-blocks the production project ref `azcjdwmkwrvhkdefznrr`.
- Use the Supabase anon/publishable key and an access token from a staging test user. Never use a service-role key.
- `SUPABASE_TEST_JWTS` may contain one test-user JWT or a comma-separated list of staging test-user JWTs. Tokens are read from environment variables and are never printed.
- The test user must be approved for the selected staging auction room.
- The script does not insert, update, or delete table rows. It sends an ephemeral Broadcast on a unique run-specific topic to trigger the same eight read operations that the current client runs after a refresh event.

## Install and run

Run from `baekya-auction-app/`:

```bash
npm install
```

PowerShell example:

```powershell
$env:LOAD_TEST_ENV = "staging"
$env:SUPABASE_URL = "https://YOUR-STAGING-PROJECT.supabase.co"
$env:SUPABASE_ANON_KEY = "YOUR_STAGING_ANON_KEY"
$env:SUPABASE_TEST_JWTS = "STAGING_TEST_USER_ACCESS_TOKEN"
$env:AUCTION_ROOM_ID = "YOUR_STAGING_AUCTION_ROOM_UUID"
$env:VUS = "30"
$env:DURATION_SECONDS = "60"
$env:BROADCAST_INTERVAL_MS = "15000"
node .\scripts\auction-loadtest.mjs
```

For local Supabase, set `LOAD_TEST_ENV=local` and `SUPABASE_URL=http://127.0.0.1:54321`.

## What it measures

- 30–50 simultaneous Supabase Realtime client connections.
- Five room-filtered Postgres Changes listeners per client.
- One synthetic Broadcast trigger that fans out to all clients.
- Eight read requests per client per trigger: room, teams, players, bids, bid count, auction history, profiles, and `get_auction_stats`.
- The existing eight-second room polling request.
- Aggregate request failures and p50/p95/p99 request latency.

## Limitations

This does not mutate a Postgres row, so it does not measure actual Postgres Changes replication fan-out or prove production capacity. Run it on staging, then compare its results with the Supabase Database, API, and Realtime reports. Do not point it at production.
