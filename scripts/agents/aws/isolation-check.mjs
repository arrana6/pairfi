import { credentialConfig } from './config.mjs';
try {
  credentialConfig();
  console.log('PASS isolated localhost database/role, 127.0.0.1:4194, HTTPS sources, service bearer, strict configuration');
} catch { console.error('FAIL runtime isolation; values suppressed.'); process.exitCode = 1; }
