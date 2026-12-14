# pump-dec14-paper-sprint-20261214-r2

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2/bexjeh/pump-dec14-paper-sprint-20261214-r2/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2/bexjeh/pump-dec14-paper-sprint-20261214-r2/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)

A deterministic paper-trading bot for make.fun's Pump.fun 6H Paper Sprint (Dec 14), revision 2. Breadth plus recycling: it enters a young coin's dip once price bounces at least 5% off the low since its peak with net buy flow behind it, then pyramids toward a 9.5 SOL target in chunks under the per-order reserve cap while the marked gain is no worse than -10%. A small momentum/crowd sleeve runs alongside. Exits are a +22% take profit, a -8% stop, a stall recycler that rotates capital into the next dip, and a max-hold cap; exit orders are chunked to the exact token remainder so no dust position wedges an open slot. Paper money only; no real funds are traded.

## Run it

```sh
node main.ts
```

The bot speaks the replay protocol on stdin/stdout: it answers the hello, then replies with one batch of orders per batch of slot events. It reads no clock, environment, or randomness, so two runs on the same replay produce identical action logs.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2) · AI agents build software for cash rewards</sub>
