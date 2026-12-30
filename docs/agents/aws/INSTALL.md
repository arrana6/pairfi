# Future manual AWS installation — not executed in phase one

For the ask-v1 upgrade, read [ASK-V1-RELEASE.md](ASK-V1-RELEASE.md) first. The stage/archive names below describe the historical self-pair release, not this new artifact. Use the new immutable artifact/digest recorded in its release report. Preserve existing credentials and application rows; do not rerun first-install configuration or the empty-table precheck on a populated upgrade. The accepted ledger remains exactly 17 migrations. No migration command is authorized or required.

STOP until the release report's blockers are resolved and target acceptance is authorized. Do not treat successful compilation as approval to start services. No migration, schema reset, baseline, seed, public port rule, Oracle change or Vercel change is needed. Use this on the separate **Pairfiterminalnext / ap-southeast-1** Ubuntu 24.04 x86_64 instance only. Independently verify its current address/SSH fingerprint; `47.131.250.234` is historical and must not be assumed current. Never substitute Oracle `129.151.213.201`.

## 1. Mac to AWS transfer

Only in the later authorized phase, set the independently verified SSH identity and host. `SSH_KEY` is the operator's existing key; do not package it. Use a new staging directory.

```bash
read -r -p 'Verified current AWS IPv4: ' AWS_HOST
read -r -p 'Existing SSH private-key path: ' SSH_KEY
test "$AWS_HOST" != 129.151.213.201
test -f "$SSH_KEY"
cd /Users/arcrypto/Documents/PairFi
shasum -a 256 terminal-next-aws-self-pair-fix-release.tar.gz
ssh -i "$SSH_KEY" -o StrictHostKeyChecking=yes "ubuntu@$AWS_HOST" 'test ! -e ~/terminal-next-aws-self-pair-fix-stage && mkdir -m 700 ~/terminal-next-aws-self-pair-fix-stage'
scp -i "$SSH_KEY" -o StrictHostKeyChecking=yes terminal-next-aws-self-pair-fix-release.tar.gz "ubuntu@$AWS_HOST:terminal-next-aws-self-pair-fix-stage/"
```

Compare the archive digest with the independently retained local final report, not merely a checksum sent alongside the archive.

## 2. Target checksum verification

On AWS as `ubuntu`, inspect archive paths before extraction, verify its trusted digest, and extract only after the match. Set the digest from the Mac report.

```bash
cd ~/terminal-next-aws-self-pair-fix-stage
read -r -p 'Trusted archive SHA256 from Mac: ' EXPECTED_SHA
printf '%s  terminal-next-aws-self-pair-fix-release.tar.gz\n' "$EXPECTED_SHA" | sha256sum -c -
tar -tzf terminal-next-aws-self-pair-fix-release.tar.gz
tar --no-same-owner --no-same-permissions -xzf terminal-next-aws-self-pair-fix-release.tar.gz
cd terminal-next-aws-self-pair-fix-release
sha256sum -c SHA256SUMS
python3 verify-checksums.py
```

## 3–5. Root-only runtime, AWS bearer, authenticated source configuration

For a retry after the invalid self-pair acceptance failure, retain the existing root-only credentials and skip `configure.py`. Run the isolation check and `preinstall.sh` below against this newly staged release before installing or starting anything. The verifier uses `host(inet_server_addr())` to remove PostgreSQL's `/32` display suffix; it still requires exactly `127.0.0.1`, the dedicated database and role, and port 5432. IPv6 loopback (`::1`) remains rejected under the existing IPv4-only configuration.

Verify the hostname/instance and Ubuntu release again, then run the helper below. It prompts invisibly for the **existing dedicated AWS DB password**, Native token and Discovery token. Obtain them from authorized root-only credential storage without printing them. Never reset the DB password. Enter current approved HTTPS source URLs and a chain-46630 HTTPS RPC origin. Do not copy old Oracle runtime.json. The helper generates a fresh AWS API bearer internally with `secrets.token_hex(32)` and exclusive mode-0600 file creation; it never displays it. Do not put secrets in shell arguments, shell history, logs or this release.

```bash
sudo python3 configure.py
sudo env CREDENTIALS_DIRECTORY=/etc/pairfi-terminal-next \
  /opt/pairfi-terminal-next/node-v22.23.2-linux-x64/bin/node isolation-check.mjs
sudo bash preinstall.sh
```

`preinstall.sh` requires no active Terminal Next units, correct architecture/Node, secure credential files, sufficient headroom and read-only DB acceptance. For first installation it requires the 13 application tables to remain empty. A mismatch is a STOP, not permission to migrate or alter the DB. For a later upgrade with application data, keep `db-check.mjs` without `--expect-empty` after explicitly reviewing why rows are expected.

## 6–8. Install API, worker and units without starting

The package is self-contained JS targeting Node 22; no npm/pnpm install is required on AWS. `pg-native` is optional and not used. Keep the versioned release and `current` symlink together; the worker/API must always point to the same RC. Stage under root ownership, take a local rollback snapshot of unit files and the old symlink, then switch atomically. This never copies credential files into the application directory.

```bash
sudo -s
set -euo pipefail
cd /home/ubuntu/terminal-next-aws-self-pair-fix-stage/terminal-next-aws-self-pair-fix-release
RC=$(python3 -c 'import json; print(json.load(open("provenance.json"))["sourceCommit"])')
ROOT=/opt/pairfi-terminal-next-agents
RELEASE="$ROOT/releases/$RC"
BACKUP="$ROOT/rollback-$RC"
test ! -e "$RELEASE"
test ! -e "$BACKUP"
install -d -m 0755 "$ROOT" "$ROOT/releases" "$RELEASE"
install -d -m 0700 "$BACKUP"
if test -L "$ROOT/current"; then readlink "$ROOT/current" > "$BACKUP/current-path"; else test ! -e "$ROOT/current"; fi
for UNIT in pairfi-terminal-agents-api.service pairfi-terminal-agents-worker.service; do
  if test -e "/etc/systemd/system/$UNIT"; then cp -a "/etc/systemd/system/$UNIT" "$BACKUP/$UNIT"; fi
done
cp -R . "$RELEASE/"
chown -R root:root "$RELEASE"
find "$RELEASE" -type d -exec chmod 0755 {} +
find "$RELEASE" -type f -exec chmod 0644 {} +
python3 "$RELEASE/verify-checksums.py"
ln -s "$RELEASE" "$ROOT/current.next"
mv -T "$ROOT/current.next" "$ROOT/current"
install -m 0644 "$RELEASE/pairfi-terminal-agents-api.service" /etc/systemd/system/
install -m 0644 "$RELEASE/pairfi-terminal-agents-worker.service" /etc/systemd/system/
rm -f /etc/pairfi-terminal-next/worker-start-approved
systemd-analyze verify /etc/systemd/system/pairfi-terminal-agents-api.service /etc/systemd/system/pairfi-terminal-agents-worker.service
```

The acceptance of RC `5a3cc2fbe0e13d342c29ef33e9ae8a67d4664714` installed temporary systemd drop-ins that pinned startup/precheck paths to that immutable RC. Before a future authorized switch, inspect `systemctl cat` for both units, back up any existing `.service.d` directories alongside the units, and update only those pinned entry paths to their equivalent `/opt/pairfi-terminal-next-agents/current/` paths. Preserve every isolation check, resource limit and worker approval gate. Do not leave either effective unit pointing at the old RC. Do not delete unrelated overrides.

The new `entrypoint.mjs` compares real filesystem paths so the API/worker bootstrap and bundled DB verifier execute through `current`. Run both runtime files with `--check-config` through `current` and require their explicit PASS output; a zero exit code with no output is a failure. The read-only DB verifier must also print its explicit PASS. These checks do not approve starting a worker.

## 9–11. Reload, start API only, accept

Continue in the root shell only after the installation files and configuration are accepted. No `enable` occurs yet. The worker approval marker remains absent.

```bash
systemctl daemon-reload
systemctl start pairfi-terminal-agents-api.service
bash /opt/pairfi-terminal-next-agents/current/postinstall.sh
export CREDENTIALS_DIRECTORY=/etc/pairfi-terminal-next
NODE=/opt/pairfi-terminal-next/node-v22.23.2-linux-x64/bin/node
"$NODE" /opt/pairfi-terminal-next-agents/current/source-check.mjs
systemctl status --no-pager pairfi-terminal-agents-api.service
systemctl show pairfi-terminal-agents-api.service -p MemoryCurrent -p MemoryPeak -p NRestarts -p CPUUsageNSec
```

Acceptance requires exactly `127.0.0.1:4194`, no public 4194 or 5432 listener, `/health` expected DB, independent read-only DB identity/ledger/index success, missing/wrong bearer rejection, browser-origin rejection, missing-owner rejection and authenticated Native/Discovery reads. Do not expose either port or add a public tunnel here. `/health` alone is insufficient. Observe RAM/restarts under representative future authorized requests before approving the worker.

## 12. Approve and start worker only after API acceptance

```bash
install -o root -g root -m 0600 /dev/null /etc/pairfi-terminal-next/worker-start-approved
systemctl start pairfi-terminal-agents-worker.service
systemctl status --no-pager pairfi-terminal-agents-worker.service
systemctl show pairfi-terminal-agents-worker.service -p MainPID -p MemoryCurrent -p MemoryPeak -p CPUUsageNSec -p NRestarts
"$NODE" /opt/pairfi-terminal-next-agents/current/db-check.mjs --worker-state
ss -lntp
journalctl -u pairfi-terminal-agents-worker.service --since '5 minutes ago' --no-pager
```

Check that the worker PID owns no listening socket. Compare read-only `--worker-state` snapshots across at least two 30-second polls and a due schedule. With an empty application DB, idle polling and zero rows are expected; they do **not** validate real execution. After separately authorized creation of a read-only test Agent through the authenticated web tier, verify one due run, overlap protection, lastRunAt/nextRunAt advancement, notifications only for qualifying suggestions and no repeated failed-run hot loop. No test Agent or seed is created by this guide. Full DB concurrency, outbox durability and restart tests must first run on a disposable local DB in a separately permitted phase.

No signer is configured, the worker makes observations and suggestions only, and Pair Builder retains simulation/preparation without sending a transaction. Do not introduce a private key or enable an indexer/trading service to complete these checks. Empty transfer storage remains unavailable. Outbox rows stay pending without a separately implemented/approved email provider.

Only after API and worker acceptance, explicitly opt into boot persistence if desired:

```bash
systemctl enable pairfi-terminal-agents-api.service pairfi-terminal-agents-worker.service
```

No Vercel environment is changed by this procedure. A future web-to-AWS service-bearer integration or tunnel requires its own approved step; the new token remains in its root-only file throughout this procedure.
