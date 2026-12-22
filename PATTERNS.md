# Volume breakout and VCP

Run a new scan to populate the Vol BO and VCP columns. Older saved scans show
dashes for these fields. The existing Final % score is unchanged. Set its
minimum to 0 to see all pattern matches.

## Volume breakout

The detector looks for a close more than 0.1% above a base or ready VCP pivot
within the last five daily bars. RVOL is signal-bar volume divided by the mean
volume of the preceding 50 bars. A confirmed breakout requires RVOL ≥ 1.5,
close strength ≥ 75% of the daily range, and extension ≤ 5% above the pivot.
RVOL ≥ 2 qualifies as strong when the other checks pass. A later close below
the pivot marks the event failed. A weak event misses confirmation checks.

The score awards 30 points for the crossing, up to 35 for RVOL, up to 20 for
close strength, and 15 for extension within 5%. The status must also be
checked because a failed event retains its original score.

## VCP

The detector examines up to 100 daily bars and confirms swings with three
bars on each side. It looks for 2–4 successive pullbacks, each at least 15%
shallower than the preceding one. The first high must be at least 15 bars
back. The latest pullback must be ≤ 8% deep for the tightness check.

Readiness requires all five checks

- Trend Template at least 7/8
- Progressive tightening
- Final contraction ≤ 8%
- Last five bars' average volume ≤ 70% of the preceding 50 bars' average
- Latest close within 5% below the pivot, with the final swing low within 15 bars

The VCP score assigns 20 points to trend, 25 to tightening, 20 to tightness,
20 to dry volume and 15 to pivot proximity. The pivot is the high of the
latest detected pullback. The dashed purple chart line shows the pivot when
at least two contractions are detected. During recent VCP breakouts, the
display preserves the setup immediately before the crossing.

These are heuristic daily-bar rules. Swing confirmation introduces a delay,
and the trend check uses the current Trend Template. In-progress daily bars
can change before the close. Results have not been backtested for profitability.

## Tests

From the project root run

`node --test tests/dashboard.test.cjs tests/patterns.test.cjs`
