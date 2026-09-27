"""Run as root on the existing VM with a reviewed native-only schema SQL file."""
import json, os, pathlib, secrets, subprocess, sys, hashlib
DB='pairfi_native_46630'; ROLE='pairfi_native_app'; OWNER='pairfi_native_owner'
def sql(statement, database='postgres'):
 return subprocess.run(['sudo','-u','postgres','psql','-X','-v','ON_ERROR_STOP=1','-At','-d',database],input=statement,text=True,capture_output=True,check=True).stdout.strip()
def private(path, value):
 p=pathlib.Path(path)
 if p.exists(): raise RuntimeError('Refusing overwrite: '+path)
 p.write_text(value);p.chmod(0o600)
schema=pathlib.Path(sys.argv[1]).read_text()
assert 'CREATE TABLE "Pair"' in schema and 'CREATE TABLE "AdminNonce"' in schema
assert all(x not in schema for x in ['Discovered','Discovery','MarketVenue','LiquiditySnapshot'])
assert sql("SELECT count(*) FROM pg_database WHERE datname='pairfi_native_46630'")=='0','Native database already exists; inspect instead of re-provisioning'
assert sql("SHOW listen_addresses") in ['localhost','127.0.0.1'], 'Postgres must stay private'
password=secrets.token_hex(32)
sql(f"CREATE ROLE {OWNER} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION; CREATE ROLE {ROLE} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION CONNECTION LIMIT 4 PASSWORD '{password}';")
sql(f'CREATE DATABASE {DB} OWNER {OWNER};')
sql(f'REVOKE ALL ON DATABASE {DB} FROM PUBLIC; GRANT CONNECT ON DATABASE {DB} TO {ROLE};')
sql(f'BEGIN; SET ROLE {OWNER}; REVOKE CREATE ON SCHEMA public FROM PUBLIC;\n'+schema+f'\nGRANT USAGE ON SCHEMA public TO {ROLE}; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO {ROLE}; GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO {ROLE}; COMMIT;',DB)
p=pathlib.Path('/etc/postgresql/16/main/pg_hba.conf'); original=p.read_text();backup=p.with_name('pg_hba.conf.before-native-46630');private(str(backup),original)
addition=f'local {DB} {ROLE} scram-sha-256\nhost {DB} {ROLE} 127.0.0.1/32 scram-sha-256\nhost {DB} {ROLE} ::1/128 scram-sha-256\n'
assert 'local all all reject' in original
p.write_text(original.replace('local all all reject',addition+'local all all reject'))
assert sql('SELECT pg_reload_conf()')=='t'
pathlib.Path('/etc/pairfi-native').mkdir(mode=0o700,exist_ok=True)
private('/etc/pairfi-native/runtime.json',json.dumps({'PAIRFI_NATIVE_DATABASE_URL':f'postgresql://{ROLE}:{password}@127.0.0.1:5432/{DB}','PAIRFI_NATIVE_ORACLE':'1','NEXT_PUBLIC_CHAIN_ID':'46630','NEXT_PUBLIC_EXPLORER_URL':'https://explorer.testnet.chain.robinhood.com','PAIRFI_GRADUATION_MODE':'V2_LEGACY_TEST','NEXT_PUBLIC_RPC_URL':'https://rpc.testnet.chain.robinhood.com','NATIVE_RPC_URL':'https://rpc.testnet.chain.robinhood.com','INDEXER_RPC_URL':'https://rpc.testnet.chain.robinhood.com','PAIRFI_DATA_MODE':'demo','PAIRFI_AUTO_VERIFY_TOKENS':'false','PAIRFI_PREVIEW_LOCK_TRADING':'false','NODE_ENV':'production','ADMIN_SESSION_SECRET':secrets.token_hex(32)}))
private('/etc/pairfi-native/token',secrets.token_hex(32)+'\n')
print(json.dumps({'database':DB,'schemaSha256':hashlib.sha256(schema.encode()).hexdigest(),'tables':sql("SELECT count(*) FROM pg_tables WHERE schemaname='public'",DB),'private':sql('SHOW listen_addresses'),'discoveryConnect':sql("SELECT has_database_privilege('pairfi_native_app','pairfi_discovery','CONNECT')"),'wholesaleCopy':False}))
