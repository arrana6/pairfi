// Configuration is an OS credential, never a shell argument or public environment file.
import {readFileSync} from 'node:fs';
const credential=(p)=>p.replace('%d',process.env.CREDENTIALS_DIRECTORY);
const config=JSON.parse(readFileSync(credential(process.env.PAIRFI_NATIVE_CONFIG),'utf8'));
Object.assign(process.env,config);
delete process.env.PAIRFI_NATIVE_API_URL;
process.env.PAIRFI_NATIVE_API_TOKEN=readFileSync(credential(process.env.PAIRFI_NATIVE_TOKEN_FILE),'utf8').trim();
if(process.env.PAIRFI_NATIVE_DISCOVERY_TOKEN_FILE){
 process.env.PAIRFI_DISCOVERY_API_TOKEN=readFileSync(credential(process.env.PAIRFI_NATIVE_DISCOVERY_TOKEN_FILE),'utf8').trim();
}
await import(new URL(process.argv[2]==='reconstruct'?'./reconstruct.mjs':'./server.mjs',import.meta.url));
