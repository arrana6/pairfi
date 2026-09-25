import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

// Check the generated serverless bundle manifest, not just Next configuration:
// a locally working registry must also receive its required file on Vercel.
const deploymentPath = resolve('contracts/deployments/46630.json');
const deployment = JSON.parse(readFileSync(deploymentPath, 'utf8'));
assert.equal(deployment.chainId, 46630);
assert.match(deployment.assetRegistry, /^0x[0-9a-fA-F]{40}$/);
for (const route of ['assets', 'config']) {
  const manifest = resolve(`.next/server/app/api/${route}/route.js.nft.json`);
  const trace = JSON.parse(readFileSync(manifest, 'utf8')) as { files: string[] };
  assert(trace.files.some(file => resolve(dirname(manifest), file) === deploymentPath),
    `${route}: authoritative 46630 deployment is absent from the server bundle`);
}
console.log('Hosted registry/config deployment bundle: PASS');
