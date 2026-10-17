# Terminal Next Preview RC2 — release blockers

Local RC2 only. Nothing in this list was changed on Vercel, Privy, AWS, or Oracle.

Previous RC `f55c4526065ae36ce7bd33dcb6193bffbf5014b7`: SUPERSEDED — DO NOT DEPLOY.
Candidate: the local commit on `integration/pairfi-terminal-next-preview-rc2-assembly` whose parent is that SHA.
Security fix included: `0f350d376a3c42af12b0b2fa964719acd680f71d`.

## Blocked before Preview configuration

1. AWS Discovery cutover and a stable Discovery API origin are not accepted. `PAIRFI_DISCOVERY_API_URL` and `PAIRFI_DISCOVERY_API_TOKEN` stay unset in source.
2. AWS Agents ask-v1 endpoint and bearer are not accepted. Do not reuse the V1 Agents URL or token.
3. `PRIVY_JWKS_URL` must be set later as a server-only https URL for Privy app `cmugugq5d023j0clexku21keu`. No PEM fallback exists.
4. Privy must allow the final Preview origin. The historical alias `https://pairfi-git-integration-pairfi-terminal-next-me-deb8.vercel.app` is not assumed to be assigned.
5. `PAIRFI_NATIVE_API_URL` and `PAIRFI_NATIVE_API_TOKEN` must be confirmed for the RC branch. The 2026-10-13 configuration snapshot recorded branch rows on `integration/pairfi-terminal-next`. Those rows do not follow this new branch, and the URL is not frozen in source.
6. `NEXT_PUBLIC_PRIVY_APP_ID` must be confirmed as the public app id above when the RC branch is configured.

## Not blockers for source assembly

- `DATABASE_URL` is not required by the hosted Terminal Next runtime.
- `AGENTS_DATABASE_URL` is not required.
- Public chain id and contract addresses resolve from source on a blank hosted env: chain `46630` and `contracts/deployments/46630.json`.
- Auto-deploy is disabled for `integration/pairfi-terminal-next`, `integration/pairfi-terminal-next-preview-rc`, and `integration/pairfi-terminal-next-preview-rc2-assembly`.
- `integration/pairfi-v1-final` stays deployment-enabled. `main` and Production are not enabled by this RC2.

## Deploy gate

READY TO DEPLOY PREVIEW NOW: NO.
Do not push this branch to remove the gate.
