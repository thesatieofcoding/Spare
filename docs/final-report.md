# Spare — Instawards final report

**Sprint:** Nov 9 – Dec 4, 2026 · **Builder:** Jesús Chávez ([@thesatieofcoding](https://github.com/thesatieofcoding)) · **Repository:** https://github.com/thesatieofcoding/Spare

Spare is an open-source kit that lets any Stellar app offer a small USDC donation at signing time ("Add US$0.50 for [foundation]?"). The donation goes straight to the foundation's own Stellar account; Spare never holds funds and takes no cut.

## Result

Both deliverables are complete and running on mainnet:

- **Deliverable 1** — `spare-sdk`, the Stellar Wallets Kit wrapper `spare-wallets-kit` and the demo app. Classic payment + donation in the same transaction and Soroban call + tagged follow-up donation, both signed with real wallets on mainnet.
- **Deliverable 2** — foundation registry on mainnet with its source verified, an indexer that runs every 3 hours, and a public dashboard showing the demo app's mainnet donations with transaction links and no donor addresses.

Every item can be checked from the [README evidence map](../README.md#deliverable-1-evidence).

## Deliverable 1 — SDK, wrapper and demo app

| SOW evidence | Status |
| --- | --- |
| Both packages on npm with READMEs and a quickstart | ✅ [`spare-sdk`](https://www.npmjs.com/package/spare-sdk), [`spare-wallets-kit`](https://www.npmjs.com/package/spare-wallets-kit) 0.1.4, [quick start](https://donatespare.xyz/docs/quick-start/) |
| Demo app live | ✅ [donatespare.xyz/demo](https://donatespare.xyz/demo/) and [demo.donatespare.xyz](https://demo.donatespare.xyz) |
| Mainnet classic payment with the donation in the same transaction | ✅ [`557f7fd0…`](https://stellar.expert/explorer/public/tx/557f7fd054207f9ab4100a0186685cce7c46e4a7038b073478e528ad7c7296f1) (Varial), also [`d711eeca…`](https://stellar.expert/explorer/public/tx/d711eeca1649aebdefb3d45a6be33bf11788f82ba75356dd9f8958bd78d4e337) (Ledger) |
| Mainnet Soroban call + tagged follow-up donation | ✅ call [`ca399e81…`](https://stellar.expert/explorer/public/tx/ca399e816de25ebb52d304d1b89ea029d2d5a1939e636f31939a3847302bd04a) + donation [`229f1e84…`](https://stellar.expert/explorer/public/tx/229f1e849a3d105bf5ddaac2f248c1da88ba95f59f79f7d4659b05d7e75299d8) (Ledger) |
| Screen recording of both flows on mainnet through the wrapper | ✅ [narrated walkthrough](https://github.com/thesatieofcoding/Spare/releases/download/d1-evidence/d1-mainnet-demo.mp4) and per-flow recordings in [`d1-evidence`](https://github.com/thesatieofcoding/Spare/releases/tag/d1-evidence) |
| Timed quickstart run, empty folder to a testnet donation | ✅ **1 min 29 s** ([recording](https://github.com/thesatieofcoding/Spare/releases/download/d1-evidence/d1-quickstart-agent-run-testnet.mp4)) |
| npm releases with provenance from GitHub Actions | ✅ [`release.yml`](../.github/workflows/release.yml) |
| Green CI | ✅ [CI on `main`](https://github.com/thesatieofcoding/Spare/actions/workflows/ci.yml?query=branch%3Amain) |

## Deliverable 2 — registry, indexer and dashboard

| SOW evidence | Status |
| --- | --- |
| Registry on mainnet, source verified | ✅ [`CCUD2477…NDG4`](https://stellar.expert/explorer/public/contract/CCUD2477YKCDKHAD4V5WIVUDPR36MHFUQI3CSWWTSMLAW735BHUWNDG4), built by stellar-expert's `soroban-build-workflow` from tag `registry-v0.1.1` (wasm `643875af…f3a2`, build attestation) |
| Demo foundation registered and domain-verified at demo.donatespare.xyz | ✅ [`register` tx](https://stellar.expert/explorer/public/tx/04ad9e57391f012c869f0681ea61447520140708aebe34093db0e51f1f637976) signed by the foundation's own account; listed in [`stellar.toml`](https://demo.donatespare.xyz/.well-known/stellar.toml); labelled **Demo** on the dashboard |
| Dashboard showing the demo app's mainnet donations with transaction links | ✅ [donatespare.xyz/dashboard](https://donatespare.xyz/dashboard/): 0.30 USDC in 3 donations from `spare-demo`, no donor addresses |
| Contract review by the named Stellar Chile developer | ⚠️ **Not received.** Requested in [issue #16](https://github.com/thesatieofcoding/Spare/issues/16); per the SOW fallback the contract is deployed labelled **unreviewed** and the review will be published there as a follow-up |
| Green CI | ✅ contract auth and duplicate registration tests, indexer attribution against fixtures including untagged payments |

## Tests

All in CI on every push: **246** SDK, **102** wrapper, **157** indexer, **297** website, **43** contract, **30** repository scripts (workflow lint, wasm export allowlist, runbook checks).

## Hypothesis results (reported, not acceptance criteria)

- **Integration time:** the quickstart took **1 min 29 s** from an empty folder to a testnet donation, against the 30-minute hypothesis. That run was done by an AI agent following the public quick start alone; no outside developer was timed.
- **npm downloads** (Nov 9 – Dec 3): `spare-sdk` 1,117 and `spare-wallets-kit` 1,190. Downloads include CI and bots, so they are not a count of integrations.
- **Outside apps integrated:** none confirmed during the sprint. The kit was shared with Stellar Chile builders in week 3.
- **Foundations registered on their own:** none yet; the only entry is the demo foundation.
- **Total donated through Spare:** 0.30 USDC on mainnet, all demo donations that return to the builder.

## What changed from the plan

- **Wallet evidence:** the plan named Ledger, Varial or LOBSTR; the mainnet recordings use Varial (classic) and Ledger (Soroban).
- **Quickstart tester:** a timed run of the quick start by an AI agent replaced the named human tester.
- **Registry review:** not received in time; deployed as "unreviewed" per the SOW fallback.
- **Schedule:** week 3 was delivered on Dec 3 instead of Nov 27. The foundation key lived in a browser wallet and Stellar Lab cannot upload contract code, so we built each transaction with the Stellar CLI and signed it in Freighter from a small local page, without the key leaving the wallet.
- **Hardening before the immutable deploy:** storage TTL extends to the network maximum, website must be a real hostname, names reject control/bidi/zero-width characters, CI checks the contract exports only its five functions, all GitHub Actions are pinned to commit SHAs.
- **Reviews before merging:** fresh reviews caught issues before production (contract-address registrations that could stall the indexer, verification order, pagination, a write token left on disk, Vercel rewrites shadowed by static files). A rebuild-cursor bug found on the first mainnet run was fixed with a regression test.

## Costs on mainnet

Registry upload 9.55 XLM (mostly storage rent), contract creation 0.02 XLM, registration 0.06 XLM.

## Next

- Publish the contract review in issue #16 when it arrives.
- Reach out to apps and foundations; report integrations and self-registered foundations.
- Keep the indexer and dashboard online (covered by the builder, not part of this award).
