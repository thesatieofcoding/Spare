# Decision: <approve | reject | suspend> — <foundation name>

- Network: <testnet | mainnet>
- Contract: <C… spare-foundations contract id>
- Account: <G… foundation account>
- Name: <name as in the application>
- Website: <hostname as in the application>
- Evidence hash: <64 hex characters, as in the application>
- Decision: <approve | reject | suspend>
- Reason code: <R01…R07, or "none" for approve>
- Date (UTC): <YYYY-MM-DD>

## Checks (docs/approval-policy.md)

| # | Check | Result | Details |
|---|---|---|---|
| 1 | Domain-verified (`ACCOUNTS` lists the account) | <pass/fail> | <stellar.toml URL> |
| 2 | Authorized USDC trustline | <pass/fail> | <issuer> |
| 3 | Evidence served with CORS `*`, hash matches | <pass/fail> | <evidence URL; served hash> |
| 4 | Public legal record, name matches | <pass/fail/demo: no legal record> | <legal_record URL; checked by signer G…> |
| 5 | `ORG_NAME` / `ORG_URL` match | <pass/fail> | <values found> |

## Notes

<Free text. Required for R07.>
