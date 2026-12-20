# 100P auction budget simulation

This is an illustrative scenario model, not a claim about actual auction outcomes. It estimates winning prices as a multiple of each grade's start price and applies the rule that every unfilled roster slot must retain at least 1P.

## Inputs

| Grade | Current start | Moderate candidate |
|---|---:|---:|
| GOD | 10P | 12P |
| S | 8P | 10P |
| A | 6P | 8P |
| B | 4P | 5P |
| C | 3P | 4P |
| D | 1P | 2P |

## Estimated five-player team cost at 2× starting price

| Team composition | Current | Candidate |
|---|---:|---:|
| S / A / B / C / D | 44P | 58P |
| GOD / S / A / A / B | 68P | 86P |
| B / C / C / D / D | 24P | 34P |

All three candidate scenarios fit within 100P at the 2× assumption and preserve the remaining-seat reserve. A top-heavy candidate roster leaves 14P, so this candidate does not immediately exhaust the budget.

## Recommendation

Do not change production start prices solely from this model. First collect several completed auctions and compare:

- average winning price by grade;
- share of teams that spend under 70P / 80P / 90P;
- unfilled roster slots and unspent budget;
- how often a team is blocked by the remaining-seat reserve.

If winning prices are consistently too low, trial the moderate candidate (GOD 12 / S 10 / A 8 / B 5 / C 4 / D 2) in a new staging room. Preserve existing rooms' saved `grade_prices`.
