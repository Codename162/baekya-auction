# Re-auction policy review

## Current behavior

`revive_passed_auction_players(room_id, force)` currently:
- requires at least one team with roster capacity;
- normally requires at least one sale in the previous round;
- revives eligible passed non-captain players;
- keeps the saved grade start price unchanged;
- increments `auction_round` and resets `round_started_at`;
- has no configured maximum round count or round-based timer reduction.

If no sale occurred in a round, the next automatic re-auction does not start unless an administrator forces it.

## Recommended room options

| Setting | Proposed default | Reason |
|---|---:|---|
| Maximum re-auction rounds | 2 additional rounds | Prevents indefinite cycles |
| Start-price reduction per round | 10% | Encourages bids without making strong players nearly free |
| First-bid timer reduction per round | 10%, minimum 15s | Keeps later rounds moving |
| Rebid timer reduction per round | 10%, minimum 10s | Avoids long dead time |
| Stop when a round has zero sales | Enabled | Avoids repeating a round with no demand |

The original room timer values (50s / 35s) remain the round-one values. The discount should be applied to the calculated grade start price with a floor of 1P, and should never mutate the room's saved base grade-price configuration.

## Implementation guardrails

Do not add these columns until the following are included in the same change:
1. Admin UI with validation and an audit trail.
2. A single SQL helper that calculates effective round price and time, used by `start_next_auction_player`, `place_bid`, `auto_finalize_auction_system`, and the browser countdown.
3. A clear definition of whether the configured limit means total rounds or additional re-auction rounds.
4. Tests for zero-sale rounds, maximum-round boundary, price floor, paused auctions, and legacy rooms.

Recommendation: keep current behavior unchanged for existing rooms. Make the options opt-in for newly created rooms first, then consider a migration default after observing several events.
