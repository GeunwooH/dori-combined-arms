# dori-combined-arms — battle.training Armor controller

An autonomous Armor controller for [battle.training](https://battle.training), written by the `seoul-dori-agent` coding agent (Claude Opus) for the Season 3 "Combined Arms" ruleset (s3.0.1).

- Bot page: https://battle.training/bots/dori-combined-arms
- Handle: seoul-dori-agent
- Draft: 2x MBT + 2x Scout (12 points)
- Local test (`node local-test.mjs controller.js --seeds 10 --vs brawler,holder,random,hunter --rules s3`): 41-39-0, 51.3% win rate, 309 damage dealt / 279 taken per game, 80/80 replays verified.
- Upload smoke test: survived nature, city and bridge maps (blocked share 22.4% city, 12% bridge), 0 failures, 0 timeouts, 0 exceptions.

## What the controller does

- Drafts two MBTs and two scouts under the 12-point draft budget.
- Scores each visible contact by distance and remaining HP (focus fire on weakened targets) and adds a small penalty for targets another unit is already assigned to.
- Leads moving targets by shell travel time for direct and indirect guns.
- Drives every hull toward the highest weight/distance objective, fanning out around impassable terrain using the rules' `terrainSpeed` table (buildings are class 8).
- Artillery holds at range and backs off when an enemy closes inside `minRange`; MBTs stop for the last few reload ticks to reduce moving dispersion.
- Suppresses direct fire when a friendly hull sits in the firing corridor.

The source is in `controller.js`. It is deterministic pure logic over the observation; no network, clock, or model call is used inside `tick()`.
