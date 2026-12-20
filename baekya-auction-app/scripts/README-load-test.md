# Realtime load test (local/staging only)

This script opens up to 50 independent Supabase Realtime clients and performs read-only room lookups. It does not place bids or mutate rows.

## Local Supabase

Start a local Supabase stack and use a test user's JWT:

```bash
SUPABASE_URL=http://127.0.0.1:54321 \
SUPABASE_ANON_KEY='<local-anon-key>' \
SUPABASE_TEST_USER_JWT='<local-test-user-access-token>' \
SUPABASE_TEST_ROOM_ID='<local-room-uuid>' \
LOAD_TEST_VUS=30 LOAD_TEST_DURATION_MS=30000 \
npm run test:load
```

## Staging Supabase

Staging must be explicitly allow-listed by its project ref. Do not point this at production:

```bash
SUPABASE_URL='https://<staging-project-ref>.supabase.co' \
SUPABASE_STAGING_PROJECT_REF='<staging-project-ref>' \
LOAD_TEST_ENV=staging \
SUPABASE_ANON_KEY='<staging-anon-key>' \
SUPABASE_TEST_USER_JWT='<staging-test-user-access-token>' \
SUPABASE_TEST_ROOM_ID='<staging-room-uuid>' \
LOAD_TEST_VUS=50 LOAD_TEST_DURATION_MS=60000 \
npm run test:load
```

The script refuses non-local targets unless both staging allow-list variables match, and explicitly refuses the known production project ref. Never use a service-role key. Supply only the public anon/publishable key and a disposable staging test-user JWT through environment variables; do not commit .env files.

The test uses one JWT across multiple connections, so it measures concurrent client connections and read pressure, not unique-user authorization or bid-write contention. Review Supabase Reports and Logs during the run. Start with 30 VUs, then 50; stop if staging CPU, connection use, or error rates approach your configured limits.
