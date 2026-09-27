#!/bin/sh
set -eu

RPC_URL="${RPC_URL:-http://anvil:8545}"
FACTORY_ADDRESS="${FACTORY_ADDRESS:-0xA51c1fc2f0D1a1b8494Ed1FE312d7C3a78Ed91C0}"

echo "[deploy] waiting for Anvil at ${RPC_URL}"
i=0
while [ "$i" -lt 60 ]; do
  if cast block-number --rpc-url "${RPC_URL}" >/dev/null 2>&1; then
    break
  fi
  i=$((i + 1))
  sleep 1
done

if ! cast block-number --rpc-url "${RPC_URL}" >/dev/null 2>&1; then
  echo "[deploy] Anvil did not become ready" >&2
  exit 1
fi

code="$(cast code "${FACTORY_ADDRESS}" --rpc-url "${RPC_URL}" 2>/dev/null || echo 0x)"
if [ "${code}" != "0x" ] && [ -n "${code}" ]; then
  echo "[deploy] PairFi already deployed at ${FACTORY_ADDRESS}"
  exit 0
fi

export PRIVATE_KEY="${PRIVATE_KEY:-0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80}"
export OPERATOR="${OPERATOR:-0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266}"
export DEPLOY_TEST_ASSETS="${DEPLOY_TEST_ASSETS:-true}"
# Explicit local/legacy V2 only. Do not silently imply production V4.
export PAIRFI_GRADUATION_MODE="${PAIRFI_GRADUATION_MODE:-V2_LEGACY_TEST}"

echo "[deploy] broadcasting Deploy.s.sol to ${RPC_URL}"
cd /work/contracts
forge script script/Deploy.s.sol:Deploy --rpc-url "${RPC_URL}" --broadcast -vv
echo "[deploy] done"
