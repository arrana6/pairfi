#!/usr/bin/python3
"""Future AWS-only interactive setup. Does not start services or open any connection."""
from pathlib import Path
import getpass
import json
import os
import secrets
import sys
from urllib.parse import quote

if os.geteuid() != 0:
    sys.exit('Run as root on the independently verified Lightsail instance.')
root = Path('/etc/pairfi-terminal-next')
root.mkdir(mode=0o700, exist_ok=True)
if root.is_symlink() or root.stat().st_uid != 0 or root.stat().st_mode & 0o077:
    sys.exit('Credential directory must be root-owned, mode 0700, not a symlink.')
if (root / 'runtime.json').exists() or (root / 'api-bearer').exists():
    sys.exit('Existing AWS runtime configuration found; refusing to overwrite or rotate it.')
print('Read the existing dedicated AWS DB password from its root-only credential file; do not reset it.')
password = getpass.getpass('Existing AWS pairfi_terminal_agents DB password (hidden): ')
if not password:
    sys.exit('Password required.')
db = 'postgresql://pairfi_terminal_agents:' + quote(password, safe='') + '@127.0.0.1:5432/pairfi_terminal_agents_preview?schema=public'
config = {'AGENTS_DATABASE_URL': db, 'TRANSFER_DATABASE_URL': db,
          'PAIRFI_AGENTS_PREVIEW_HOST': 'pairfi-git-integration-pairfi-terminal-next-me-deb8.vercel.app',
          'AGENTS_POLL_MS': '30000', 'NEXT_PUBLIC_CHAIN_ID': '46630'}
for source in ('NATIVE', 'DISCOVERY'):
    config[f'PAIRFI_{source}_API_URL'] = input(f'Current approved Oracle {source} HTTPS URL: ').strip()
    config[f'PAIRFI_{source}_API_TOKEN'] = getpass.getpass(f'Existing {source} read bearer (hidden): ')
config['NEXT_PUBLIC_RPC_URL'] = input('Approved read-only chain 46630 HTTPS RPC origin: ').strip()
old_mask = os.umask(0o077)
try:
    # Exclusive creation avoids clobbering an existing runtime or token.
    with (root / 'runtime.json').open('x') as f:
        json.dump(config, f, indent=2)
        f.write('\n')
    with (root / 'api-bearer').open('x') as f:
        f.write(secrets.token_hex(32) + '\n')
finally:
    os.umask(old_mask)
print('Created root-only runtime.json and new AWS-only api-bearer; no values printed. Run isolation-check next.')
