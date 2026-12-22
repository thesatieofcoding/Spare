# spare-foundations

Soroban contract for opt-in foundation approval, separate from the open v1 registry ([`contracts/registry`](../registry)). A foundation applies with its own account, and an admin account approves, rejects or suspends it, following the published [approval policy](../../docs/approval-policy.md). There are no funds, no token handling and no upgrade function.

Status: **testnet only** in this sprint. The mainnet deploy, after an external review, is planned for the next Instaward.

## Functions

| Function | Signed by | Effect |
|---|---|---|
| `__constructor(admin)` | deployer | Sets the initial admin. |
| `apply(account, name, website, evidence_hash)` | `account` | Creates or resubmits the application, always in `Pending`. Clears any previous reason and note. |
| `approve(account, note_hash)` | admin | `Pending` → `Approved`. Fails with `SelfApproval` if `account` is the admin. |
| `reject(account, reason, note_hash)` | admin | `Pending` → `Rejected`. |
| `suspend(account, reason, note_hash)` | admin | `Approved` → `Suspended`. |
| `withdraw(account)` | `account` | Deletes the application, in any status. A later `apply` starts again in `Pending`. |
| `propose_admin(new_admin)` | admin | Stores the proposed admin; a new proposal replaces the previous one. |
| `accept_admin()` | proposed admin | Makes the proposed admin the admin. |
| `get(account)` | — | `Option<Application>`. |
| `admin()`, `pending_admin()` | — | Current and proposed admin. |

```
apply ──► Pending ──approve──► Approved ──suspend──► Suspended
             │                                          
             └──reject──► Rejected
apply from any status ──► Pending        withdraw from any status ──► (deleted)
```

- `name`: 1–64 bytes of UTF-8, with no control, bidi or zero-width characters and no leading or trailing whitespace.
- `website`: a bare lowercase hostname. These are the same rules as v1, tested against the shared `fixtures/hostname-vectors.txt`.
- `evidence_hash` and `note_hash`: `BytesN<32>`, the SHA-256 of the exact bytes (see `scripts/spare-hash.mjs`).
- `reason`: the symbol `R01`…`R07`.

The admin is a Stellar account, and the contract only calls `admin.require_auth()`. A classic multisig account's own signers and medium threshold therefore decide who can sign.

## Storage and TTL

- Instance storage holds `Admin` and `PendingAdmin`.
- Persistent storage holds `Application(account)`.

Every write extends both the entry and the instance to the network maximum, read at call time. The extension only happens once less than `max_ttl - 30 days` remains. `withdraw` deletes the entry.

The contract never extends its own code: the rent for about 27 KB of code at the maximum TTL costs more than one transaction can pay (on testnet, about 480 XLM against a fee limit of 429 XLM). Anyone can extend the code separately with `stellar contract extend` (`ExtendFootprintTTL`), which needs no auth. The seed script does it after each deploy.

## Errors

| Code | Error |
|---|---|
| 1 | `NotFound` |
| 2 | `InvalidName` |
| 3 | `InvalidWebsite` |
| 4 | `InvalidReason` |
| 5 | `InvalidStatus` (transition not allowed) |
| 6 | `SelfApproval` |
| 7 | `NoPendingAdmin` |

## Events

Topics are `("spare", <kind>, <address>)`, and the data is a vec. They are emitted only on success.

| Kind | Topic address | Data |
|---|---|---|
| `apply` | account | `[name, website, evidence_hash]` |
| `approve` | account | `[note_hash]` |
| `reject` | account | `[reason, note_hash]` |
| `suspend` | account | `[reason, note_hash]` |
| `withdraw` | account | `[name, website]` (last values) |
| `propose_admin` | current admin | `[proposed]` |
| `accept_admin` | new admin | `[previous]` |

## Develop

```
cargo test -p spare-foundations
cargo build -p spare-foundations --release --target wasm32v1-none
node scripts/check-registry-exports.mjs --contract foundations   # exports exactly the functions above
```

Testnet setup (admin multisig, deploy, demo foundation, decisions): [`scripts/testnet-seed`](../../scripts/testnet-seed).
