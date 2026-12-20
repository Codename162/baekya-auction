# Auction release smoke-test checklist

Run against local Supabase with disposable test accounts and seed data. Do not run bid/write scenarios against production as a substitute for staging.

## Preconditions
- [ ] Use the PR branch and a clean install.
- [ ] Use a local Supabase stack, local test users, and a disposable auction room.
- [ ] Apply the three new migration files to the local database in timestamp order.
- [ ] Confirm the local database contains the expected RPCs and indexes.
- [ ] Keep the production project ref and the inactive test project ref out of all environment variables.

## Functional smoke tests

### Room access and initial synchronization
- [ ] Signed-out visitor cannot read an auction snapshot.
- [ ] Signed-in user without room access cannot read another room's snapshot.
- [ ] Approved participant can open the selected room and sees the room, teams, players, bids, history, and stats.
- [ ] Switch rapidly between two rooms; late responses from the previous room do not overwrite the newly selected room.
- [ ] Remove/deny room access and verify the UI does not continue to expose room data after access refresh.

### Realtime state merge
- [ ] New player appears once; duplicate INSERT delivery does not duplicate the row.
- [ ] Player UPDATE changes only the matching player and recalculates team roster counts.
- [ ] Player DELETE removes the player and updates roster counts.
- [ ] Team INSERT/UPDATE/DELETE updates team order and roster counts.
- [ ] Bid INSERT updates the visible bid list and count; UPDATE/DELETE do not create duplicates or negative counts.
- [ ] Auction-history INSERT adds one history row, shows one winner notice/celebration, and refreshes stats no more often than the 15-second guard.
- [ ] Unrelated room updates do not trigger the selected auction room's state or room-directory refresh.

### Auction lifecycle (two or more browser sessions)
- [ ] Start an auction; all sessions show the same current player and deadline.
- [ ] Place competing bids from two sessions; each session converges to the same highest team and amount.
- [ ] Verify first-bid and rebid deadlines use the room's configured seconds.
- [ ] Verify a late/stale bid is rejected by the database.
- [ ] Verify automatic finalize awards the player exactly once.
- [ ] Verify no-bid timeout marks the player passed exactly once.
- [ ] Pause and resume; all sessions converge and the deadline remains consistent.
- [ ] Disconnect one browser, make a bid in another, reconnect the first, and verify it resynchronizes.
- [ ] Hide a tab and restore it; verify it refreshes without a burst of duplicate full loads.

### Timeout authorization
- [ ] Admin can call the browser timeout fallback for the room.
- [ ] A captain of a team in the room can call the fallback.
- [ ] A regular participant cannot call the fallback.
- [ ] A captain from another room cannot call the fallback.
- [ ] Multiple eligible clients reaching the deadline concurrently finalize only once (advisory lock + idempotent finalizer).

### Load-test script safety
- [ ] Local URL is accepted.
- [ ] A non-local URL without both staging allow-list variables is rejected.
- [ ] Production project ref is rejected even if staging variables are supplied.
- [ ] More than 50 VUs is clamped to 50 and duration is clamped to 120 seconds.
- [ ] Script performs only SELECTs and Realtime subscriptions; it never writes auction data.
- [ ] Run 30 VUs, inspect errors/CPU/connections, then run 50 VUs only if the local environment remains healthy.

## Evidence to record
- [ ] CI run URL and commit SHA.
- [ ] Local migration output and local smoke-test results.
- [ ] Load-test JSON output (target, VUs, duration, connected, errors, reads, readErrors).
- [ ] Before/after API request counts for the same event volume.
- [ ] Any failed case, reproduction steps, and browser console/network evidence.

## Known limits before release
- CI covers lint, pure merge-function unit tests, and production build; it does not run a live Supabase integration test.
- The load script measures concurrent Realtime subscriptions and periodic read pressure only. It does not publish writes/events, test unique-user authorization, or simulate bid contention.
- While an auction is running, the client retains an 8-second room-state safety poll. The signed-in client also samples server time using four RPC calls every 30 seconds. Include both in the baseline request estimate; do not describe the post-change request load as zero.
- A real multi-user auction lifecycle test and dashboard CPU/API/Realtime comparison remain release gates.
