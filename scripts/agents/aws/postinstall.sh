#!/bin/bash
set -euo pipefail
cd /opt/pairfi-terminal-next-agents/current
NODE=/opt/pairfi-terminal-next/node-v22.23.2-linux-x64/bin/node
export CREDENTIALS_DIRECTORY=/etc/pairfi-terminal-next
python3 verify-checksums.py
"$NODE" isolation-check.mjs
"$NODE" db-check.mjs
"$NODE" health-check.mjs
ss -H -lntp > /run/pairfi-terminal-listeners.txt
python3 - <<'PY'
from pathlib import Path
lines = Path('/run/pairfi-terminal-listeners.txt').read_text().splitlines()
api = [line for line in lines if line.split()[3].endswith(':4194')]
assert len(api) == 1 and api[0].split()[3] == '127.0.0.1:4194'
db = [line for line in lines if line.split()[3].endswith(':5432')]
assert db and all(line.split()[3] in ('127.0.0.1:5432', '[::1]:5432') for line in db)
print('PASS localhost API/PostgreSQL listener isolation')
PY
systemctl show pairfi-terminal-agents-api.service -p ActiveState -p MainPID -p MemoryCurrent -p MemoryPeak -p CPUUsageNSec -p NRestarts
echo 'Run source-check.mjs separately only during the approved live acceptance phase.'
