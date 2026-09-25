import assert from 'node:assert/strict';
import { oracleRead } from '@/lib/discovery/remote';
async function main(){
 const before={...process.env};const original=globalThis.fetch;
 const calls:string[]=[];
 globalThis.fetch=async(input,init)=>{calls.push(String(input));assert.equal(new Headers(init?.headers).get('authorization'),'Bearer '+'x'.repeat(64));return Response.json({ok:true});};
 try{
  process.env.PAIRFI_DISCOVERY_API_URL='https://discovery.example/';process.env.PAIRFI_DISCOVERY_API_TOKEN='x'.repeat(64);
  process.env.PAIRFI_NATIVE_ORACLE='1';process.env.PAIRFI_NATIVE_DISCOVERY_LOOPBACK='1';delete process.env.PAIRFI_NATIVE_API_URL;
  await oracleRead('home');assert.equal(calls.pop(),'http://127.0.0.1:4188/home');
  await assert.rejects(()=>oracleRead('http://127.0.0.1:5432/'));await assert.rejects(()=>oracleRead('https://evil.example/'));
  process.env.PAIRFI_NATIVE_API_URL='https://native.example';await oracleRead('home');assert.equal(calls.pop(),'https://discovery.example/home');
  delete process.env.PAIRFI_NATIVE_API_URL;delete process.env.PAIRFI_NATIVE_DISCOVERY_LOOPBACK;await oracleRead('home');assert.equal(calls.pop(),'https://discovery.example/home');
  delete process.env.PAIRFI_DISCOVERY_API_TOKEN;await assert.rejects(()=>oracleRead('home'));
  console.log('PASS fixed native loopback discovery API, SSRF rejection, Vercel HTTPS separation and missing credential denial');
 }finally{globalThis.fetch=original;for(const key of Object.keys(process.env))if(!(key in before))delete process.env[key];Object.assign(process.env,before);}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
