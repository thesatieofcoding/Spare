# Week 3 — Nov 21–27, 2026 (delivered Dec 3)

Spare lets any Stellar app offer a small USDC donation at signing time. The donation goes straight to the foundation's account; Spare never holds funds and takes no cut.

## Summary

The foundation registry is live on mainnet with its source verified, the demo foundation is registered and domain-verified, and the public dashboard shows its mainnet donations. The indexer now runs on its own every 3 hours. This week's goal was met a few days late.

## Added

- **Registry on mainnet**: contract [`CCUD2477…NDG4`](https://stellar.expert/explorer/public/contract/CCUD2477YKCDKHAD4V5WIVUDPR36MHFUQI3CSWWTSMLAW735BHUWNDG4), deployed from the verified build of [`registry-v0.1.1`](https://github.com/thesatieofcoding/Spare/releases/tag/registry-v0.1.1_spare-registry_pkg0.1.1_cli25.1.0) (wasm sha256 `643875af…f3a2`). stellar.expert shows it linked to its source in this repository.
  - Code upload: [`a3d4f426…`](https://stellar.expert/explorer/public/tx/a3d4f426b47fd60ffe04c28d0d60db15871a44ef6f7947d5b09c69d501b6b5c5)
  - Contract creation: [`e45be973…`](https://stellar.expert/explorer/public/tx/e45be97393d4ef7baabe8dc7fd9bcf1442e132c4bb62e55a86d35713a8520896)
- **Demo foundation registered**: `register` signed by the foundation's own account, [`04ad9e57…`](https://stellar.expert/explorer/public/tx/04ad9e57391f012c869f0681ea61447520140708aebe34093db0e51f1f637976). It is domain-verified through the `stellar.toml` at [demo.donatespare.xyz](https://demo.donatespare.xyz/.well-known/stellar.toml).
- **Public dashboard on mainnet**: [donatespare.xyz/dashboard](https://donatespare.xyz/dashboard/) shows the demo foundation, US$0.30 received through Spare in 3 donations from the app `spare-demo`, with links to each transaction and no donor addresses.
- **"Demo" label** on the demo foundation in Foundations and Dashboard: its donations return to the builder.
- **Indexer running on schedule**: GitHub Actions every 3 hours, writing the snapshot to the `data` branch and rebuilding the site when the data changes.
- **Demo at its own address**: [demo.donatespare.xyz](https://demo.donatespare.xyz).
- **Shared with Stellar Chile builders** in the community channel.

## Changed

- The review request for the contract moved to [issue #16](https://github.com/thesatieofcoding/Spare/issues/16), opened from the maintainer account, pointing at the exact tagged code and build.

## Fixed

- First mainnet run: a Horizon-only rebuild moved the indexer cursor past the registration event. The cursor was reset so the index run replayed from the deploy ledger; a code fix is planned for next week.

## Progress vs. plan

- Goal: indexer and static dashboard → **done, live on mainnet**.
- Goal: registry on mainnet with source verified → **done**.
- Goal: register and verify the demo foundation → **done** (active, TTL until ledger 68,905,903, about 6 months).
- Goal: publish the human review → **not in yet** ([#16](https://github.com/thesatieofcoding/Spare/issues/16)). Per the plan, the registry is deployed and labelled "unreviewed" until the review is published.
- Goal: share the kit with Stellar Chile builders → **done**.
- Tests: 156 indexer, 297 website, 43 contract, all green in CI.

## Blockers and lessons

- The foundation's key was in a browser wallet (Freighter), not on the hardware wallet, and Stellar Lab cannot upload contract code. We built and simulated each transaction with the Stellar CLI and signed it in Freighter from a small local page, so the key never left the wallet.
- Uploading the contract code cost 9.55 XLM, mostly storage rent; creating the contract and registering cost under 0.1 XLM together.
- The registry cannot be changed after deploy, so shipping a verified build first mattered: anyone can check that the code on mainnet is the code in this repository.

## Next week

- Deliverable 2 evidence in the README and the final report.
- Fix the rebuild cursor so a first run on a new network never skips registry events.
- Closing article and brand kit.

## Links

- Video: https://github.com/thesatieofcoding/Spare/releases/download/instawards-week-3/instawards-week-3.mp4
- Post on X: https://x.com/sparexlm/status/2128331820903141431
- Commits: https://github.com/thesatieofcoding/Spare/commits/main
