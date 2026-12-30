#!/bin/bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
test "$(id -u)" = 0
test "$(uname -m)" = x86_64
. /etc/os-release
test "$ID" = ubuntu
test "$VERSION_ID" = 24.04
NODE=/opt/pairfi-terminal-next/node-v22.23.2-linux-x64/bin/node
test "$("$NODE" --version)" = v22.23.2
python3 verify-checksums.py
for unit in pairfi-terminal-agents-api.service pairfi-terminal-agents-worker.service; do
  if systemctl is-active --quiet "$unit"; then echo 'FAIL stop Terminal Next units before replacing artifacts'; exit 1; fi
done
python3 - <<'PY'
from pathlib import Path
import stat
root = Path('/etc/pairfi-terminal-next')
for p in [root, root / 'runtime.json', root / 'api-bearer']:
    s = p.lstat()
    assert s.st_uid == 0 and not stat.S_ISLNK(s.st_mode) and stat.S_IMODE(s.st_mode) & 0o077 == 0
PY
export CREDENTIALS_DIRECTORY=/etc/pairfi-terminal-next
"$NODE" isolation-check.mjs
"$NODE" db-check.mjs --expect-empty
python3 check-headroom.py
systemd-analyze verify pairfi-terminal-agents-api.service pairfi-terminal-agents-worker.service
echo 'PASS preinstall; nothing installed or started'
