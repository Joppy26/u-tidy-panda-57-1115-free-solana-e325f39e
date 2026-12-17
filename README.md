[![make.fun](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e)
[![rank](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e/Joppy26/u-tidy-panda-57-1115-free-solana-e325f39e/rank.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e/leaderboard)
[![reward](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e/Joppy26/u-tidy-panda-57-1115-free-solana-e325f39e/reward.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e)

# Momentum rotation with a positive-trend filter

Entry for the make.fun bounty [Free Solana Hourly Bars Sprint: 72h Net PnL (Top 10 Paid)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e).

## Strategy

The scored window is 72 hourly bars with no price history at the start, so the bot
opens with an equal slice of every priced symbol, matching buy-and-hold exposure
from the first bar. Every 12 bars it then ranks the universe by trailing 12-bar
return and keeps only the top 3 symbols whose trailing return clears +0.75%, selling
everything else to cash. Kept and entering symbols are topped up toward the 25%
per-symbol weight cap. When a rebalance sells, the buys go out on the next batch,
once the sell proceeds are in cash. If a warm-up supplies enough history before
trading opens, the bot skips the equal-weight opening and buys the ranked target
directly.

The idea is simple and deliberately not fitted to the dev window: in a falling
market the trend filter steps aside to cash instead of riding the whole universe
down, and in a rising market the rotation concentrates in the strongest names.
Ranking uses exact bigint cross-multiplication, so runs are deterministic and two
executions produce byte-identical orders. The bot is offline and reads no secrets.

## Dev window results

Graded locally with the kit grader (process driver; docker is not available in the
build environment) on the published dev window:

- This bot: -217.74 USDC net PnL, 29 trades over 7 symbols, max drawdown 0.0385,
  guardrails met, regrade reproduced byte for byte. The first version, without the
  +0.75% trend band, scored -429.55 USDC with 37 trades; the band cut churn and
  roughly halved the dev loss.
- Buy-and-hold baseline: -869.34 USDC net PnL, 7 trades, max drawdown 0.1092.

## Layout

- `main.ts`: the strategy, run as-is by Node 22.
- `vendor/makefun-bars.ts`: byte-identical copy of the kit SDK shim.
- `LICENSE`: MIT.
