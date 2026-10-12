# Future manual rollback

Run only on the independently verified AWS Terminal Next instance. This stops the two Terminal Next units, disables boot start, removes worker approval and optionally restores previous application/unit files. It never changes database rows/schema, credentials, Oracle, Vercel or V1 services. It does not restore a DB backup and does not automatically start the old version.

```bash
sudo -s
set -euo pipefail
ROOT=/opt/pairfi-terminal-next-agents
RC=$(python3 -c 'import json; print(json.load(open("/opt/pairfi-terminal-next-agents/current/provenance.json"))["sourceCommit"])')
BACKUP="$ROOT/rollback-$RC"
test -d "$BACKUP"
systemctl stop pairfi-terminal-agents-worker.service
systemctl stop pairfi-terminal-agents-api.service
systemctl disable pairfi-terminal-agents-worker.service pairfi-terminal-agents-api.service
rm -f /etc/pairfi-terminal-next/worker-start-approved
if test -f "$BACKUP/current-path"; then
  PREVIOUS=$(cat "$BACKUP/current-path")
  test -d "$PREVIOUS"
  ln -s "$PREVIOUS" "$ROOT/current.rollback"
  mv -T "$ROOT/current.rollback" "$ROOT/current"
fi
for UNIT in pairfi-terminal-agents-api.service pairfi-terminal-agents-worker.service; do
  if test -f "$BACKUP/$UNIT"; then
    cp -a "$BACKUP/$UNIT" "/etc/systemd/system/$UNIT"
  else
    rm -f "/etc/systemd/system/$UNIT"
  fi
done
systemctl daemon-reload
ss -lntp
```

Confirm no listener on 4194 and no remaining Terminal Next worker process. PostgreSQL must stay running and unchanged. On first install there is no older release; retaining the stopped release files and root-only configuration allows inspection and later retry. Preserve the failed release and rollback snapshot for evidence. Any old-version restart needs renewed config/schema compatibility and API acceptance; no rollback command runs migrations or overwrites database contents.
