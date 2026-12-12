# Spare approval policy v0

This policy says what Spare checks before an admin approves a foundation in the `spare-foundations` contract ([`contracts/foundations`](../contracts/foundations)). The checks are published here and applied the same way to every application; they are not decided case by case.

**What "approved" means.** The foundation passed the checks below when the decision was signed. It is **not** an endorsement, an audit or a guarantee, and Spare does not vouch for how a foundation uses donations.

Approval is optional. The open v1 registry keeps working, and domain-verified foundations keep working in the SDK. Each app decides whether to offer only approved foundations.

## How a foundation applies

1. Publish `stellar.toml` on its website (SEP-1). `ACCOUNTS` lists the foundation's account, and `ORG_NAME` and `ORG_URL` match the application.
2. Hold an authorized trustline to Circle's USDC on that account.
3. Publish the [evidence file](#evidence-file) at `https://<website>/.well-known/spare-evidence.json`.
4. Call `apply(account, name, website, evidence_hash)`, signed by the foundation's own account. `evidence_hash` is the SHA-256 of the evidence file's exact bytes.

The application starts in `Pending`. Calling `apply` again, with new or the same data, always puts it back in `Pending`. An approval therefore always refers to the data that was reviewed.

## The checks

A foundation is approved only if all five hold. The decision note records the result of each one.

| # | Check | How it is checked |
|---|---|---|
| 1 | Domain-verified: `stellar.toml` on the application's website lists the account in `ACCOUNTS`. | Automatically: fetch `https://<website>/.well-known/stellar.toml`. |
| 2 | The account has an authorized USDC trustline (Circle's issuer for the network). | Automatically: read the account from Horizon. |
| 3 | `spare-evidence.json` is served from the same website with `Access-Control-Allow-Origin: *`, and its SHA-256 equals `evidence_hash`. | Automatically: `node scripts/spare-hash.mjs --evidence <website>`. |
| 4 | The evidence links to a public record of a registered non-profit legal entity whose name matches the application. | By the signer: open `legal_record` and compare the names. |
| 5 | The `stellar.toml` organization fields (`ORG_NAME`, `ORG_URL`) match the application. `ORG_NAME` equals the application name, and `ORG_URL`'s host is the application's website. | Automatically, from the same `stellar.toml`. |

USDC issuers: mainnet `GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN`, testnet `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`.

## Reason codes

`reject` (from `Pending`) and `suspend` (from `Approved`) carry one of these codes. The contract refuses any other value.

| Code | Meaning |
|---|---|
| `R01` | Not domain-verified (check 1). |
| `R02` | No authorized USDC trustline (check 2). |
| `R03` | Evidence file missing, not readable cross-origin, or hash mismatch (check 3). |
| `R04` | No public legal record, or name mismatch (check 4). |
| `R05` | `stellar.toml` organization fields do not match (check 5). |
| `R06` | Request by the foundation. |
| `R07` | Other, explained in the decision note. |

A rejected or suspended foundation can fix the problem and call `apply` again, which starts a new review in `Pending`. A foundation can also `withdraw` its application at any time.

## Evidence file

Served at `https://<website>/.well-known/spare-evidence.json`:

- **CORS:** the response carries `Access-Control-Allow-Origin: *`, as for `stellar.toml` under SEP-1, so browsers and wallets can read it.
- **Status:** HTTP 200 at that exact URL, with no redirect.
- **Size:** at most 4096 bytes.
- **Encoding:** UTF-8 JSON.

```json
{
  "spare_evidence": 1,
  "name": "Fundación Ejemplo",
  "legal_record": "https://registry.example.gov/entities/12345",
  "contact": "https://ejemplo.org/contacto",
  "jurisdiction": "CL"
}
```

| Field | Required | Meaning |
|---|---|---|
| `spare_evidence` | yes | Format version, `1`. |
| `name` | yes | The organization's legal name, as it appears in the public record. |
| `legal_record` | yes | `https://` URL of the organization's entry in a public registry of non-profit legal entities. |
| `contact` | yes | `https://` URL of a contact page on the foundation's own website. |
| `jurisdiction` | no | ISO 3166-1 alpha-2 country code of the registry. |
| `demo` | no | `true` only for [testnet demo foundations](#demo-foundations-testnet-only); their `legal_record` points to that section of this policy. |

**The hash is over the exact bytes served.** Reformatting, a different line ending or a byte-order mark all change it. If the file changes after the application, the hash no longer matches. The directory then shows "evidence changed" and the SDK stops offering the foundation until it applies again with the new hash. Nothing is uploaded to Spare, and no personal data goes on-chain: only the hash.

## Decision notes

Every decision has a public note in this repository at `decisions/<account>/<YYYY-MM-DD>.md`, with a `-2`, `-3`… suffix for later decisions on the same day. Start from [`decisions/TEMPLATE.md`](../decisions/TEMPLATE.md). The note records:

- the network and contract id;
- the application (account, name, website, evidence hash);
- the decision and its reason code;
- the result of each check, and who did check 4.

`note_hash` is the SHA-256 of the note's exact bytes (`node scripts/spare-hash.mjs <note>`). It goes into the decision transaction and is emitted in its event, so a note cannot be changed afterwards without it showing. The note is written before the transaction is signed and committed with the decision. Seeded testnet decisions are committed right after the seed runs.

## Admin

The admin is a Stellar account. The contract calls `admin.require_auth()`, so the account's own signers and thresholds decide who can sign. On testnet it is a 2-of-3 multisig: three signers of weight 1, every threshold at 2 (Soroban authorization uses the medium threshold), and master key weight 0. One lost key does not stop decisions, and one stolen key cannot approve alone. Rotation is two-step: `propose_admin` (signed by the current admin), then `accept_admin` (signed by the new admin). The admin account cannot approve its own application.

## Demo foundations (testnet only)

The testnet directory includes demo foundations operated by the Spare builder to show every status. They are not registered non-profits. Their decision notes record check 4 as **"demo: no legal record"**, and the directory labels them **Demo**. This exception exists only on testnet and never applies on mainnet.
