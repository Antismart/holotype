#!/usr/bin/env bash
# Fails if anything that looks like a credential is tracked by git.
# Leaked keys disqualify a hackathon submission, so this runs in CI and
# as a pre-commit hook (see docs/CONTRIBUTING.md).
set -euo pipefail

patterns=(
  'CG-[A-Za-z0-9]{16,}'                 # CoinGecko API keys
  '"secretKey"[[:space:]]*:'            # exported Solana keypairs
  '-----BEGIN [A-Z ]*PRIVATE KEY-----'  # PEM private keys
  'postgres(ql)?://[^[:space:]:]+:[^[:space:]@]+@'  # DSNs with a password
)

status=0
mapfile -t files < <(git ls-files -- . ':!:.env.example' ':!:scripts/scan-secrets.sh' ':!:package-lock.json')

for pattern in "${patterns[@]}"; do
  [ "${#files[@]}" -gt 0 ] || break
  if hits=$(grep -nEI "$pattern" "${files[@]}" 2>/dev/null) && [ -n "$hits" ]; then
    echo "Possible secret matching /$pattern/:" >&2
    echo "$hits" >&2
    status=1
  fi
done

if git ls-files --error-unmatch .env >/dev/null 2>&1; then
  echo '.env is tracked by git. Remove it and keep secrets in .env.local.' >&2
  status=1
fi

if [ "$status" -eq 0 ]; then
  echo 'Secret scan clean.'
fi
exit "$status"
