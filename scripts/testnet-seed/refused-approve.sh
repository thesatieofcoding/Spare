#!/bin/bash
# Evidence: an `approve` signed by a non-admin account is refused before submission.
# The application must be Pending; otherwise the contract would stop on its status, not on auth.
# Usage: scripts/testnet-seed/refused-approve.sh <CONTRACT_ID>
set -u
ID="${1:?usage: refused-approve.sh <CONTRACT_ID>}"
KEY=spare-fdn-demo-uno
ACCOUNT=$(stellar keys address "$KEY")
HASH=$(printf '0%.0s' {1..64})
NET=(--network testnet)
say() { printf '\n\033[1m# %s\033[0m\n' "$*"; }
status() { stellar contract invoke --id "$ID" --source "$KEY" "${NET[@]}" --send=no -- get --account "$ACCOUNT" 2>/dev/null | sed -E 's/.*"status":"([A-Za-z]+)".*/status: \1/'; }
sequence() { curl -s "https://horizon-testnet.stellar.org/accounts/$ACCOUNT" | sed -nE 's/.*"sequence": "([0-9]+)".*/account sequence: \1/p' | head -1; }

echo "contract:   $ID"
echo "foundation: $ACCOUNT"
say "1. The application is waiting for a decision"
before=$(status); echo "$before"
[ "$before" = "status: Pending" ] || { echo "The application must be Pending first."; exit 2; }
seq_before=$(sequence); echo "$seq_before"

say "2. The foundation tries to approve itself: the CLI has no admin signature"
echo "\$ stellar contract invoke --source $KEY -- approve --account <foundation> --note_hash 00..00"
stellar contract invoke --id "$ID" --source "$KEY" "${NET[@]}" -- approve --account "$ACCOUNT" --note_hash "$HASH" 2>&1; one=$?

say "3. Same call with authorization enforced: the contract itself refuses"
echo "\$ stellar contract invoke --build-only ... | stellar tx simulate --auth-mode enforce"
out=$(stellar contract invoke --id "$ID" --source "$KEY" "${NET[@]}" --build-only -- approve --account "$ACCOUNT" --note_hash "$HASH" 2>/dev/null \
  | stellar tx simulate --source "$KEY" "${NET[@]}" --auth-mode enforce 2>&1); two=$?
echo "$out" | head -4

say "4. Nothing reached the chain"
after=$(status); seq_after=$(sequence); echo "$after"; echo "$seq_after"
if [ $one -ne 0 ] && [ $two -ne 0 ] && [[ "$out" == *"Error(Auth, InvalidAction)"* ]] && [ "$before" = "$after" ] && [ "$seq_before" = "$seq_after" ]; then
  printf '\nRefused: only the admin can approve.\n'
else
  printf '\nUNEXPECTED RESULT\n'; exit 1
fi
