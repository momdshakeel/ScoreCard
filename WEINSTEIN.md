# Weinstein stages

The scanner uses weekly OHLCV aggregated from the available daily history.
Classification is a heuristic approximation and has not been backtested.

- Stage 2 requires a 30-week SMA rising more than 1% over four weeks and
  a close more than 2% above it.
- Stage 4 uses the reverse thresholds.
- A flat SMA (within 1% over four weeks), close within 8% of it and a
  12-week high-to-low range within 25% can be Stage 1 after a confirmed
  decline or Stage 3 after a confirmed advance. The preceding trend must
  have been seen within 26 weeks when entering the range.
- Ambiguous cases and histories shorter than 34 weeks are unclassified.
- Early means up to 8 observed weeks in a stage and Late means 26 or more.
  The age is unknown when the stage already existed at the first measurable
  week. The current week can change before it closes.
- Volume confirmation requires a close beyond the prior 10-week high or low
  on at least 1.5 times the prior 10-week average volume in the last four
  weeks. The current calendar week is excluded from volume confirmation.
- The evidence score is a heuristic based on slope and volume confirmation.
  It is not a probability. Current partial weeks receive a small penalty.

Setup scoring keeps 100 total points. Trend structure receives 15 and
Weinstein stage 10. Stage 2 earns 85% of its weight, or 100% with volume
confirmation, and 65% when late. Stages 1, 3 and 4 earn 35%, 20% and 0%
respectively. Stage 2 is required for a Strong setup. Other component
weights remain relative strength 25, base/VCP 20, breakout volume 15 and
risk/liquidity 15. These proposed weights remain unvalidated.

Run a fresh scan after updating to populate stage fields and new scores.
