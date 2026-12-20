#!/usr/bin/env bash
# Secret scanner: fails the run if any credential-shaped string is found in
# the working tree, the sanitized archive or the legacy extraction.
# Usage: bash scripts/secret-scan.sh
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# Key-shaped patterns. The legacy leaked key is assembled from two halves so
# this script itself never contains it.
LEGACY_HALF_A="sk--4h46"
LEGACY_HALF_B="Di"
PATTERNS=(
  # OpenAI-style keys
  'sk-(proj-)?[A-Za-z0-9_-]{20,}'
  # Anthropic keys
  'sk-ant-[A-Za-z0-9_-]{20,}'
  # Stripe secret keys
  'sk_(live|test)_[A-Za-z0-9]{16,}'
  # AWS access key ids
  'AKIA[0-9A-Z]{16}'
  # Private key blocks
  '-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----'
  # The specific key that leaked in the original archive
  "${LEGACY_HALF_A}${LEGACY_HALF_B}[A-Za-z0-9_-]*"
)
EXCLUDES=(--exclude-dir=node_modules --exclude-dir=.git --exclude-dir=dist --exclude-dir=artifacts --exclude-dir=coverage --exclude-dir=.vite)

fail=0
echo "secret scan — $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "root: $ROOT"
echo

for pat in "${PATTERNS[@]}"; do
  echo "pattern: $pat"
  if grep -rInE "${EXCLUDES[@]}" --binary-files=without-match -- "$pat" . > /tmp/dd-scan-hits.txt 2>/dev/null; then
    # Allow the scanner's own pattern table (it holds templates, not values).
    filtered=$(grep -v "^./scripts/secret-scan.sh:" /tmp/dd-scan-hits.txt | grep -v "^./tests/secretScanner.test.ts:" || true)
    if [ -n "$filtered" ]; then
      echo "  HITS:"; echo "$filtered" | sed 's/^/    /'; fail=1
    else
      echo "  0 hits outside the scanner's own pattern table"
    fi
  else
    echo "  0 hits"
  fi
done

echo
echo "archive: DeepDiverTool.zip"
python3 - <<'PY'
import re, sys, zipfile
z = zipfile.ZipFile("DeepDiverTool.zip")
pats = [rb"sk-(proj-)?[A-Za-z0-9_-]{20,}", rb"sk-ant-[A-Za-z0-9_-]{20,}", rb"sk_(live|test)_[A-Za-z0-9]{16,}", rb"AKIA[0-9A-Z]{16}", rb"-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----", (b"sk--4h46" + b"Di[A-Za-z0-9_-]*")]
bad = []
names = z.namelist()
for n in names:
    if n.endswith("/"): continue
    data = z.read(n)
    for p in pats:
        if re.search(p, data):
            bad.append((n, p.decode()))
print(f"  entries: {len(names)}")
print(f"  nested .git entries: {sum(1 for n in names if '/.git/' in n or n.endswith('/.git'))}")
print(f"  memory-storage.json entries: {sum(1 for n in names if n.endswith('memory-storage.json'))}")
print(f"  hits: {len(bad)}")
for b in bad[:20]: print("   ", b)
sys.exit(1 if bad else 0)
PY
[ $? -ne 0 ] && fail=1

echo
echo "legacy extraction: legacy/DeepDiverTool"
for pat in "${PATTERNS[@]}"; do
  if grep -rInE --binary-files=without-match -- "$pat" legacy/ > /tmp/dd-scan-legacy.txt 2>/dev/null; then
    echo "  pattern matched: $pat"; head -5 /tmp/dd-scan-legacy.txt | sed 's/^/    /'; fail=1
  fi
done
echo "  data/memory-storage.json present: $([ -e legacy/DeepDiverTool/data/memory-storage.json ] && echo YES || echo no)"
echo "  data/SECURITY-NOTE.md present:    $([ -e legacy/DeepDiverTool/data/SECURITY-NOTE.md ] && echo yes || echo NO)"

echo
if [ "$fail" -eq 0 ]; then echo "RESULT: clean (exit 0)"; else echo "RESULT: HITS FOUND (exit 1)"; fi
exit "$fail"
