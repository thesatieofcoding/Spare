# Week 4 — Nov 30 – Dec 4, 2026

Spare lets any Stellar app offer a small USDC donation at signing time. The donation goes straight to the foundation's account; Spare never holds funds and takes no cut.

## Summary

Both deliverables are complete on mainnet and every item can be checked from the README. This week we closed the evidence map, wrote the final report, labelled the registry "unreviewed" as the plan allows, and fixed a bug found on the first mainnet indexer run.

## Added

- **Deliverable 2 evidence map** in the [README](https://github.com/thesatieofcoding/Spare#deliverable-2-evidence): registry contract and its verified build, registration transaction, `stellar.toml`, dashboard, indexer runs, demo subdomain and CI.
- **[Final report](https://github.com/thesatieofcoding/Spare/blob/main/docs/final-report.md)**: what was delivered against the plan, test counts, hypothesis results, what changed and why, mainnet costs.
- **Mainnet section** in the registry README with the contract id and the "unreviewed" label.

## Fixed

- **Indexer rebuild** no longer moves the RPC cursor past registry events. On the first mainnet run a Horizon-only rebuild skipped the foundation's registration; now the first run is `index` and `rebuild` keeps the cursor, with a regression test. The runbook was updated.
- **CI back to green** on `main`: a website test still expected the old review issue number.

## Progress vs. plan

- Goal: demo app on mainnet, classic + donation and Soroban + follow-up → **done** (week 2).
- Goal: donations shown on the dashboard with transaction links → **done**: [0.30 USDC in 3 donations](https://donatespare.xyz/dashboard/).
- Goal: timed quickstart run → **done**: 1 min 29 s (hypothesis: under 30 minutes).
- Goal: README evidence map and final report → **done**.
- Tests: 246 SDK, 102 wrapper, 157 indexer, 297 website, 43 contract, 30 scripts, all green in CI.

## Blockers and lessons

- The contract review did not arrive by day 20, so the registry ships labelled "unreviewed" and the review stays open in [issue #16](https://github.com/thesatieofcoding/Spare/issues/16).
- No outside app or foundation has integrated yet; adoption is the next job now that the kit is complete.

## Next

- Closing article and brand kit.
- Publish the contract review when it arrives.
- Reach out to Stellar apps and foundations to try Spare.

## Links

- Video: https://github.com/thesatieofcoding/Spare/releases/download/instawards-week-4/instawards-week-4.mp4 (English subtitles: [instawards-week-4.en.srt](https://github.com/thesatieofcoding/Spare/releases/download/instawards-week-4/instawards-week-4.en.srt))
- Post on X: https://x.com/sparexlm/status/2128995262811050212
- Commits: https://github.com/thesatieofcoding/Spare/commits/main
