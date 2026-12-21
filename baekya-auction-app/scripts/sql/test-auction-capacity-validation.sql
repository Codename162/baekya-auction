-- Local/staging SQL assertions for auction_team_capacity_error.
-- Run only after migration 20261221000700 has been applied.
-- This script is read-only and aborts on the first failed assertion.

DO $test$
BEGIN
  IF public.auction_team_capacity_error(100, 0, 5, 96) IS NOT NULL THEN
    RAISE EXCEPTION 'Expected a 96P first bid to preserve four 1P roster slots.';
  END IF;

  IF public.auction_team_capacity_error(100, 0, 5, 97) IS DISTINCT FROM '남은 팀원 자리를 채울 최소 1P씩은 남겨야 합니다.' THEN
    RAISE EXCEPTION 'Expected a 97P first bid to fail the reserve rule.';
  END IF;

  IF public.auction_team_capacity_error(100, 5, 5, 1) IS DISTINCT FROM '팀원 정원이 가득 찼습니다.' THEN
    RAISE EXCEPTION 'Expected a full roster to reject another player.';
  END IF;

  IF public.auction_team_capacity_error(5, 0, 5, 6) IS DISTINCT FROM '잔여 예산이 부족합니다.' THEN
    RAISE EXCEPTION 'Expected a bid above remaining budget to fail.';
  END IF;

  IF public.auction_team_capacity_error(100, 3, 5, 99) IS NOT NULL THEN
    RAISE EXCEPTION 'Expected 99P with one remaining slot to preserve 1P.';
  END IF;

  IF public.auction_team_capacity_error(100, 3, 5, 100) IS DISTINCT FROM '남은 팀원 자리를 채울 최소 1P씩은 남겨야 합니다.' THEN
    RAISE EXCEPTION 'Expected 100P with one remaining slot to fail the reserve rule.';
  END IF;

  RAISE NOTICE 'auction_team_capacity_error assertions passed.';
END;
$test$;
