# Spare testnet seed (`spare-foundations`)

Recreates the testnet setup of the [`spare-foundations`](../../contracts/foundations) contract from scratch. Run it for the first deploy and again after every testnet reset; the README must then list the new contract id within 24 hours.

1. **Admin account, 2 of 3.** Three signers of weight 1: two local keys and the Ledger. Every threshold is 2 and the master key has weight 0. This is applied only while the master key still signs; an account that is already configured is never changed.
2. **New contract.** Built from source and deployed with the admin as constructor argument.
3. **Demo foundations.** Funded by friendbot, given a testnet USDC trustline, then each calls `apply` with the hash of its served evidence file.
4. **Demo decisions.** For each decision, the script runs policy checks 1, 2, 3 and 5. It refuses to approve if any of them fails. It then writes the note `decisions/<account>/<date>.md` and submits the decision with the note's hash. The admin is the transaction source, and the two local signers sign the envelope (2 of 3).

Secrets are read at runtime with `stellar keys secret <name>` and never written anywhere. Week 1 seeds one demo foundation (approved); week 3 adds one per status.

## Keys (once, backed up)

Create each key and **save its secret in your password manager before using it**:

```
stellar keys generate spare-fdn-admin
stellar keys generate spare-fdn-signer-1
stellar keys generate spare-fdn-signer-2
stellar keys generate spare-fdn-demo-uno
stellar keys secret <name>        # back up each one
```

The third admin signer is the Ledger: pass only its public key in `SPARE_LEDGER_SIGNER`. Use an account index other than the one holding funds, for example `stellar keys add spare-ledger-1 --ledger --hd-path 1`, then `stellar keys address spare-ledger-1`.

After a testnet reset the same keys recreate the same addresses, so the demo foundations' published files stay valid.

## Run

From the repository root (the script uses paths relative to it):

```
cargo build -p spare-foundations --release --target wasm32v1-none
packages/spare-sdk/node_modules/.bin/tsx --tsconfig scripts/testnet-seed/tsconfig.json scripts/testnet-seed/run.mts site
#   → deploy apps/demo-foundations (see its README) and check the evidence URL
SPARE_LEDGER_SIGNER=G... packages/spare-sdk/node_modules/.bin/tsx --tsconfig scripts/testnet-seed/tsconfig.json scripts/testnet-seed/run.mts run
```

The script prints the contract id, the admin and signers, and every transaction link. Then:

- update the README Testnet section;
- commit the decision notes it wrote.

Typecheck: `packages/spare-sdk/node_modules/.bin/tsc -p scripts/testnet-seed/tsconfig.check.json`.

## Refused non-admin `approve` (evidence for the SOW)

A foundation's own key tries to approve its own application. Authorization fails during simulation, before anything is submitted, so no transaction reaches the chain. Record this in the terminal:

```
stellar contract invoke --id <CONTRACT_ID> --source spare-fdn-demo-uno --network testnet \
  -- approve --account $(stellar keys address spare-fdn-demo-uno) --note_hash 0000000000000000000000000000000000000000000000000000000000000000
```

The matching unit test is `a_foundation_cannot_approve_itself` in `contracts/foundations/src/test.rs`.
