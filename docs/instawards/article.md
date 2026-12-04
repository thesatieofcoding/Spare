# Spare: adding a small donation to any Stellar payment

*Jesús Chávez · December 2026 · Instawards Chile closing article*

At Chilean pharmacies and supermarkets the cashier asks *"¿Dona su vuelto?"*: would you like to donate your change? Most people say yes or no in a second, and the coins add up to real money for foundations. The ask works because it happens at the moment of paying, when the wallet is already open and the amount is tiny.

Stellar is a good fit for this. Fees are low enough that a US$0.50 donation is worth sending, and USDC makes the amount mean the same thing to the donor and to the foundation. What was missing was a package an existing app could drop in to make that ask at signing time. A user who wanted to give had to leave the app, find a foundation and send a second payment. Almost nobody does that.

Over the four weeks of Instawards (November 9 to December 4, 2026) I built Spare, an open-source kit for that ask. Before the user signs, the app shows **"Add US$0.50 for [foundation]?"** or **"Round up to the next dollar?"**. If the user says yes, the donation goes straight from their account to the foundation's own Stellar account. Spare never holds funds and takes no cut.

## How it works

Spare has two npm packages. [`spare-sdk`](https://www.npmjs.com/package/spare-sdk) is the core library and [`spare-wallets-kit`](https://www.npmjs.com/package/spare-wallets-kit) wraps Stellar Wallets Kit, so an app that already signs with the kit changes one call: `kit.signTransaction` becomes `spare.signTransaction`. The wrapper parses the transaction, checks whether a donation can be offered, shows a confirmation modal and then signs either the original transaction or the one with the donation.

The interesting part is that Stellar has two kinds of transactions, and each needs a different approach.

**Classic transactions** (payments, path payments, any classic operation) can hold several operations. Spare appends a USDC payment to the foundation in the same transaction, raises the fee for the extra operation and sets the memo `spare:<appId>` if the memo is free. The purchase and the donation succeed or fail together, and the user signs once. On a Ledger the donation shows up as its own "Payment 0.50 USDC" line, so the device tells the user exactly what they are approving.

**Soroban calls** (`InvokeHostFunction`) can hold only one operation, so nothing can be appended. Spare waits until the contract call succeeds and then sends a separate, tagged follow-up payment. That needs a second signature, and the modal says so before the user accepts. Being honest about the second signature mattered more than hiding it.

Every donation carries the `spare:<appId>` memo, so anyone can trace it on-chain and attribute it to the app that sent it.

## Rules that are enforced in code

A donation kit touches other people's money, so the design started from a short list of guarantees, each backed by tests:

- **The user always decides.** Nothing is added without an explicit yes. Declining signs the original transaction, byte for byte.
- **Only Circle's USDC.** Foundations receive USDC from Circle's issuer and nothing else; look-alike assets are rejected. A donor can pay in XLM, and a path payment converts it so the foundation still receives exactly the USDC amount shown.
- **Only domain-verified foundations.** A foundation proves who it is with an existing Stellar standard: its account must be listed in the `stellar.toml` of its own website ([SEP-1](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0001.md)). Nobody approves foundations by hand, and "verified" means exactly that, nothing more.
- **Never block a payment.** Before offering anything, Spare checks that the foundation has an authorized USDC trustline, that the user has one too, and that their balance covers the donation, the purchase and the fee. If any check fails, no donation is offered. If anything inside Spare errors, the original transaction is signed.
- **Safe pass-through.** Partly signed, multisig and fee-bump transactions are never modified, because adding an operation changes the hash and the fee that other signers already approved.
- **Private by design.** The public dashboard aggregates by app and foundation and never lists donor addresses.

## Deliverable 1: the kit and the demo

The first two weeks went into the SDK, the wrapper and a [demo app](https://donatespare.xyz/demo/). Both flows run on mainnet with real wallets: a classic payment with the donation in the same transaction, signed with Varial and with a Ledger, and a Soroban call followed by a tagged donation, signed with a Ledger. The packages are on npm with provenance from GitHub Actions, and the [quick start](https://donatespare.xyz/docs/quick-start/) goes from an empty folder to a testnet donation.

To test that quick start, I had an AI agent follow the public docs alone, timed. It took **1 minute 29 seconds**, against a hypothesis of under 30 minutes. That is not the same as an outside developer integrating it, and I report it that way, but it shows the docs are complete enough to follow without help.

## Deliverable 2: registry, indexer and dashboard

The second half made the donations visible.

The **registry** is a small Soroban contract where a foundation registers its account, name and website. Only the foundation's own account can write its entry. There is no admin, no upgrade function and no token handling. Before deploying it as an immutable contract, I hardened it: storage TTL extends to the network maximum, the website must be a real lowercase hostname, names reject control, bidirectional and zero-width characters, and CI checks that the contract exports only its five functions. It is [live on mainnet](https://stellar.expert/explorer/public/contract/CCUD2477YKCDKHAD4V5WIVUDPR36MHFUQI3CSWWTSMLAW735BHUWNDG4), built by stellar-expert's verified build workflow from a tagged commit, so anyone can check that the deployed code matches the source. The human review I requested did not arrive in time, so the contract ships labelled **unreviewed**, and the review will be published in the open [issue](https://github.com/thesatieofcoding/Spare/issues/16).

The **indexer** runs every three hours on GitHub Actions. It reads registry events and USDC payments to registered foundations from Stellar RPC, re-checks each foundation's `stellar.toml`, and writes a `snapshot.json` to a `data` branch. RPC keeps only about a week of history, so the indexer persists everything it sees, and a rebuild command replays from Horizon instead of RPC. Donations are attributed only from the `spare:` memo; payments to a foundation without it are shown apart as "unattributed".

The **[dashboard](https://donatespare.xyz/dashboard/)** is a set of static pages built from that snapshot: total received through Spare, number of donations, which apps sent them and a link to each transaction. Today it shows the demo foundation with 0.30 USDC in three donations, all from the demo app, with no donor addresses.

## What went wrong, and what I learned

Not everything went to plan.

Deploying the registry took longer than expected. The foundation's key lived in a browser wallet, and Stellar Lab cannot upload contract code. I built each transaction with the Stellar CLI and signed it in Freighter from a small local page, so the key never left the wallet. Week 3 shipped a week late because of it.

The first mainnet run of the indexer found a real bug: a rebuild from Horizon moved the RPC cursor past the registry events, so the foundation's registration was skipped. I reset the cursor, fixed the code and added a regression test. Fresh reviews before each merge caught other problems before they reached production, from a token left on disk to hosting rewrites shadowed by static files.

The honest result on adoption is zero. No outside app has integrated Spare yet, and no foundation has registered on its own. The packages were downloaded about 1,100 times each during the sprint, but that number includes CI and bots, so I don't count it as usage. The kit is finished; getting it used is the next job.

## What's next

- Reach out to Stellar apps and foundations, starting with the Chilean community, and report real integrations.
- Publish the contract review when it arrives.
- Keep the indexer and dashboard running.

Everything is MIT-licensed and the evidence for each claim in this article is linked from the [README](https://github.com/thesatieofcoding/Spare). If you build on Stellar and want your users to be able to give a little at checkout, the quick start is at [donatespare.xyz](https://donatespare.xyz).

Thanks to Tellus Coop and Stellar Chile for running Instawards.
