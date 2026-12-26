# December · Week 1 — Dec 14–18, 2026

Spare lets any Stellar app offer a small USDC donation at signing time. The donation goes straight to the foundation's account; Spare never holds funds and takes no cut. This sprint adds an opt-in approval layer on testnet: foundations apply, an admin approves them against a public policy, and every decision is a public transaction with a public note.

## Summary

We wrote `spare-foundations`, the contract that holds foundation applications and the admin's decisions, with 46 tests. We published the approval policy, which lists the five checks, the reason codes and the evidence file format. We also wrote the seed script that sets up the testnet admin with 2-of-3 signers, deploys the contract and runs a demo application and approval. The contract runs [on testnet](https://stellar.expert/explorer/testnet/contract/CDYZUEPKHMXBGT2HPYIYKAHCL3EXZ2H7O3K6UHZKL6JLXDB4DQYQDZGT), where a demo foundation applied and was approved by two of the admin's three signers.

## Added

- **[`spare-foundations` contract](https://github.com/thesatieofcoding/Spare/tree/main/contracts/foundations)**, separate from the open v1 registry:
  - `apply`, `approve`, `reject`, `suspend`, `withdraw`, and a two-step admin rotation (`propose_admin`, `accept_admin`).
  - Only the foundation's own account can apply or withdraw, and only the admin can decide. Any change to an approved entry sends it back to `Pending`.
  - Each decision carries a reason code (`R01`–`R07`) and the SHA-256 of its decision note, emitted in the event.
  - No funds, no token handling, no upgrade function. Storage TTL is extended on every write.
  - 46 tests: auth for every call, a foundation cannot approve itself, the status transitions, the reason codes, name and website validation (the same hostname vectors as v1), events only on success, and TTL.
- **[Approval policy](https://github.com/thesatieofcoding/Spare/blob/main/docs/approval-policy.md)**: what each check means, the evidence file format (`/.well-known/spare-evidence.json`) and where decision notes live, plus a [note template](https://github.com/thesatieofcoding/Spare/blob/main/decisions/TEMPLATE.md).
- **`scripts/spare-hash`**: computes the SHA-256 of a decision note, or fetches a foundation's evidence file and hashes it. It rejects redirects, files over 4 KB, and files served without `Access-Control-Allow-Origin: *`.
- **[Testnet seed script](https://github.com/thesatieofcoding/Spare/tree/main/scripts/testnet-seed)**, which:
  - funds the accounts;
  - sets up the admin with three signers of weight 1, thresholds at 2 and its master key at 0;
  - deploys the contract and extends its code for about 60 days;
  - runs `apply`, the automated checks, the decision note and a two-signature `approve`;
  - with the `decisions` command, runs the remaining calls on a seeded contract.
- **Demo foundation site** (`apps/demo-foundations`): the `stellar.toml`, evidence file and page of "Fundación Demo Uno" at `uno.demo.donatespare.xyz`. It is a testnet demo, not a real charity.

## Changed

- **CI**: a new `foundations` job runs the contract tests, builds the wasm and checks its exports. The export check now keeps a separate allowlist per contract.

## Progress vs. plan

- Goal: every contract test passes in CI → **done**: [46 of 46, green run](https://github.com/thesatieofcoding/Spare/actions/runs/50950166180).
- Goal: `apply` and a two-signature `approve` on testnet → **done**: [`apply`](https://stellar.expert/explorer/testnet/tx/176f7af5d0fb5bb527cfcabcd122016b8d34f2bce9a53eda97825faf50260030) and [`approve`](https://stellar.expert/explorer/testnet/tx/0b88e04287348704d6e90a7fdbea2a37f2161c3541d734ad1e838bfdc236363e) on contract [`CDYZ…DZGT`](https://stellar.expert/explorer/testnet/contract/CDYZUEPKHMXBGT2HPYIYKAHCL3EXZ2H7O3K6UHZKL6JLXDB4DQYQDZGT).
- Goal: the seed script recreates the setup from scratch → **done**: one run from empty accounts took 38 seconds and produced [a separate contract](https://stellar.expert/explorer/testnet/contract/CAMCVHAU5BURB6MHQP23T4NXVDEYN5MEUEV35CAFER4I36G7MWIUYFOJ), used only for this check.
- Goal: approval policy published → **done**.
- Goal: recording of a non-admin `approve` refused before submission → **done**: [recording](https://github.com/thesatieofcoding/Spare/releases/download/instawards-december-week-1/refused-approve.mp4), reproducible with `scripts/testnet-seed/refused-approve.sh`.
- Also on testnet, ahead of closing Deliverable 1: [`suspend`](https://stellar.expert/explorer/testnet/tx/79e3e7748ac3ced89df82c71aafc6202a2bcd1876e3f13782eca89a2b2abd52d), [`reject`](https://stellar.expert/explorer/testnet/tx/3dfbc016f509ccb546a5917188eff0fff408a6cc3d767a043639b3679d5b416a), [`withdraw`](https://stellar.expert/explorer/testnet/tx/8c7c92df060df572f3ef8c14887127d01cb9582763896a885708ad1f81f4cb5b), and the admin rotation to one signer ([`propose_admin`](https://stellar.expert/explorer/testnet/tx/4ca601166c75d40dda18ede0621b3d715052e373e7497bbd43647cb4d88a4430), [`accept_admin`](https://stellar.expert/explorer/testnet/tx/960088afb1b2c8781a8546bca0012b1f336e9c07a2b145c072e40f400114a658)) and back ([`propose_admin`](https://stellar.expert/explorer/testnet/tx/01d54f11762be22ccd6c861c3a6e1a76a5528c3d9727192da4d1a0ec3f4595e1), [`accept_admin`](https://stellar.expert/explorer/testnet/tx/883aaf8588ffbc5a83d9870b29fd7cff35644c516ca37ae892e51fbb15ba2b55)).
- Tests: 46 foundations contract, 43 registry contract, 39 scripts.

## Blockers and lessons

- Vercel serves existing files before it applies rewrites, so a per-host rewrite in the main site would never reach `/.well-known/stellar.toml`. The demo foundation sites live in their own Vercel project.
- The first deploy failed: the constructor extended the contract code to the network's maximum lifetime, and that rent (about 480 XLM) is more than one transaction can pay. The contract now extends only its own instance and entries, and the seed extends the code separately.
- Week 1 closed late: the testnet run waited on the demo foundation's domain and on the third admin signer.

## Next

- Week 2: the apply page and the admin panel, with the policy checks and a share link so two signers can approve, one of them with Varial.

## Links

- Video (1 min, in Spanish with English subtitles): https://github.com/thesatieofcoding/Spare/releases/download/instawards-december-week-1/december-week-1.mp4
- Post on X: added here when published.
- Testnet contract on stellar.expert: https://stellar.expert/explorer/testnet/contract/CDYZUEPKHMXBGT2HPYIYKAHCL3EXZ2H7O3K6UHZKL6JLXDB4DQYQDZGT
- CI run: https://github.com/thesatieofcoding/Spare/actions/runs/50950166180
- Commits: https://github.com/thesatieofcoding/Spare/commits/main
